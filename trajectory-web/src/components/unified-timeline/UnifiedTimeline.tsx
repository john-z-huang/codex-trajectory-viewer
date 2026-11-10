import { useId, useMemo } from "react";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { buildUnifiedTimeline } from "./model.ts";
import { useUnifiedData } from "./useUnifiedData.ts";
import { UnifiedEvent } from "./UnifiedEvent.tsx";

interface UnifiedTimelineProps {
  detail: SessionMetadataDto;
  rollout: TimelineProps["rollout"];
  active: boolean;
  tabId?: string;
}

function LoadStatus({ data }: { data: ReturnType<typeof useUnifiedData> }) {
  const complete = data.rolloutComplete && data.historyComplete;
  return (
    <div className="unified-load-status">
      <p role="status">
        JSONL 已加载 {data.loadedLines} / {data.totalLines} 行 · SQLite 历史
        {data.historyComplete ? "已加载完毕" : "仍有未加载记录"}
      </p>
      {data.error && (
        <p className="warning" role="alert">
          {data.error}
        </p>
      )}
      {(!complete || data.error) && (
        <button type="button" onClick={data.loadMore} disabled={data.loading}>
          {data.loading ? "正在整合…" : "加载更多记录"}
        </button>
      )}
      {complete && <span>已整合全部可用记录</span>}
    </div>
  );
}

function TimelineIntroduction() {
  return (
    <header>
      <h2>整合时间线</h2>
      <p>
        按任务轮次排列，轮内按时间排序；明确的工具调用关系优先于时间戳。两类来源保留各自记录，关联不代表内容去重。
      </p>
      <p className="source-note">
        缺少标识的轮次按 JSONL
        上下文推定；无法确认的关联单独展示。时间未知的记录保留来源顺序。
      </p>
    </header>
  );
}

export function UnifiedTimeline(props: UnifiedTimelineProps) {
  const data = useUnifiedData(props);
  const scope = `unified-${useId()}`;
  const timeline = useMemo(
    () => buildUnifiedTimeline(data),
    [data.entries, data.sources, data.rolloutComplete, data.historyComplete],
  );
  return (
    <section className="unified-timeline" aria-label="整合时间线">
      <TimelineIntroduction />
      <LoadStatus data={data} />
      {timeline.warnings.map((warning) => (
        <p className="warning" key={warning}>
          {warning}
        </p>
      ))}
      {timeline.groups.map((group) => (
        <section
          className="unified-turn"
          data-turn-id={group.turnId ?? undefined}
          key={group.id}
        >
          <h3>
            {group.title} <small>{group.events.length} 条记录</small>
          </h3>
          {group.turnId && (
            <code className="unified-turn-id">{group.turnId}</code>
          )}
          {group.events.map((event) => (
            <UnifiedEvent
              key={event.id}
              event={event}
              scope={scope}
              sessionId={props.detail.id}
              revision={props.rollout?.revision}
              active={props.active}
              tabId={props.tabId}
            />
          ))}
        </section>
      ))}
      {!timeline.groups.length && !data.loading && <p>暂无可整合记录。</p>}
      <LoadStatus data={data} />
    </section>
  );
}
