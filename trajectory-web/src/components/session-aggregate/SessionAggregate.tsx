import { useState, useMemo, useEffect, useSyncExternalStore } from "react";
import type { OpenSession } from "../../types/session.ts";
import type { AggregateInput } from "./resources.ts";
import { AggregateStore, type AggregateSnapshot } from "./store.ts";
import { SourceStatus } from "./AgentStatus.tsx";
import { AggregateTimeline } from "./AggregateTimeline.tsx";

interface Props extends AggregateInput {
  active: boolean;
  onOpenSession?: OpenSession;
}

function Summary({
  snapshot,
  paused,
  toggle,
}: {
  snapshot: AggregateSnapshot;
  paused: boolean;
  toggle: () => void;
}) {
  const { model, agents, limit, pending, records } = snapshot;
  const loaded = agents.filter((s) => s.done).length;
  const errors = agents.filter((s) => s.error).length;
  const partial =
    limit ||
    model.warnings.length ||
    agents.some((s) => !s.done || s.warnings.length || s.agent.reason);
  return (
    <header className="aggregate-summary">
      <div>
        <h2>聚合轨迹</h2>
        <span role="status">
          {loaded} / {agents.length} 个代理已读完 · {model.activityCount} 个活动
          · {records} 条来源记录
        </span>
        {pending.length > 0 && !limit && (
          <button type="button" onClick={toggle}>
            {paused ? "继续读取" : "暂停读取"}
          </button>
        )}
      </div>
      <p>各来源独立采集。按根轮次排列，时间先后不代表因果关系。</p>
      {!!partial && (
        <p className="warning">
          部分结果 ·{" "}
          {limit
            ? "达到缓存上限，请在单会话中继续阅读。"
            : "排序与归属随证据补全。"}
          {errors > 0 && ` ${errors} 个代理读取失败，可展开来源重试。`}
        </p>
      )}
    </header>
  );
}
function useAggregate(props: Props) {
  // 将列表与本次根窗口一起固定。列表刷新先于详情返回，不应提前重读子线程。
  const store = useMemo(
    () => new AggregateStore(props),
    [
      props.detail.id,
      props.detail.subagents,
      props.detail.supplementRevision,
      props.rollout?.revision,
    ],
  );
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.read,
    store.read,
  );
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (props.active && !paused) store.start();
    return store.stop;
  }, [store, props.active, paused]);
  return { snapshot, paused, setPaused, store };
}
export function SessionAggregate(props: Props) {
  const { snapshot, paused, setPaused, store } = useAggregate(props);
  const root = snapshot.model.graph.rootSessionId;
  const retry = (id: string) => {
    setPaused(false);
    store.retry(id);
  };
  return (
    <section className="session-aggregate" aria-label="聚合轨迹">
      <Summary
        snapshot={snapshot}
        paused={paused}
        toggle={() => setPaused(!paused)}
      />
      {root && root !== props.detail.id && (
        <p>
          当前仅展示此代理及其后代。{" "}
          <button
            type="button"
            onClick={() => props.onOpenSession?.(root, { source: "aggregate" })}
          >
            查看根会话聚合轨迹
          </button>
        </p>
      )}
      <SourceStatus
        snapshot={snapshot}
        actions={{ retry, onOpenSession: props.onOpenSession }}
      />
      <AggregateTimeline
        snapshot={snapshot}
        model={snapshot.model}
        active={props.active}
        tabId={props.tabId}
        onOpenSession={props.onOpenSession}
      />
    </section>
  );
}
