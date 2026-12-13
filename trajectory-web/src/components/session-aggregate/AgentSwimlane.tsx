import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualWindow } from "../../hooks/useVirtualWindow.ts";
import {
  buildLanes,
  type Mark,
  type Lane,
} from "../../lib/trajectory/analysis/lanes.ts";
import type { Interval } from "../../lib/trajectory/analysis/intervals.ts";
import {
  AggregateCard,
  GroupCard,
  type CardActions,
} from "./AggregateCard.tsx";
import { LaneRow, markLabel } from "./LaneRow.tsx";
import { Ruler, SwimlaneControls } from "./SwimlaneControls.tsx";
import type { Analysis } from "./analysis.ts";
import { Pages } from "./MetricEvidence.tsx";

interface Props {
  analysis: Analysis;
  actions: CardActions;
  selectRange: (range: Interval) => void;
}
interface ListProps {
  lanes: Lane[];
  window: Interval | null;
  actions: CardActions;
  thread?: string;
  choose: (marks: Mark[]) => void;
}
function useLaneWindow({ lanes, actions, thread }: ListProps) {
  const panel = useRef<HTMLDivElement>(null);
  const itemKeys = useMemo(
    () => lanes.map((lane) => lane.agent.threadId),
    [lanes],
  );
  const getScrollElement = useCallback(() => panel.current, []);
  const view = useVirtualWindow({
    itemKeys,
    getScrollElement,
    enabled: actions.active,
    estimatedHeight: 110,
    overscanPx: 200,
    maxItems: 24,
  });
  const { scrollToIndex } = view;
  useLayoutEffect(() => {
    if (!thread || !actions.active) return;
    const index = itemKeys.indexOf(thread);
    if (index < 0) return;
    const id = requestAnimationFrame(() => scrollToIndex(index));
    return () => cancelAnimationFrame(id);
  }, [thread, itemKeys, actions.active, scrollToIndex]);
  return { view, panel };
}
function VirtualLanes(props: ListProps) {
  const { lanes, window, actions, choose } = props;
  const { view, panel } = useLaneWindow(props);
  const { start, end, offsetTop, offsetBottom } = view.range;
  return (
    <>
      <Ruler window={window} />
      <div
        className="lane-viewport"
        ref={panel}
        tabIndex={0}
        role="region"
        aria-label="代理泳道"
      >
        <section ref={view.listRef} role="list">
          <div aria-hidden="true" style={{ height: offsetTop }} />
          {lanes.slice(start, end).map((lane, i) => {
            const key = lane.agent.threadId;
            return (
              <div
                role="listitem"
                key={key}
                data-virtual-index={start + i}
                data-virtual-key={key}
                ref={(node) => view.registerItem(key, node)}
              >
                <LaneRow
                  lane={lane}
                  window={window}
                  selected={actions.selected}
                  choose={choose}
                />
              </div>
            );
          })}
          <div aria-hidden="true" style={{ height: offsetBottom }} />
        </section>
        {!lanes.length && <p>当前筛选没有匹配的代理。</p>}
      </div>
    </>
  );
}
function Selected({ analysis, actions }: Pick<Props, "analysis" | "actions">) {
  const item = analysis.byId.get(actions.selected);
  if (!item || !analysis.laneIds.has(item.row.id)) return null;
  const { row, result } = item;
  const target = item.target ?? item.replyTo;
  const header =
    !row.activity &&
    !row.agent.depth &&
    actions.model.groups.find((g) => g.id === row.id);
  const issuer = target && row.agent.label + " → " + target.label;
  return (
    <section className="lane-selection" aria-label="泳道活动详情">
      <div>
        <button type="button" onClick={() => actions.jump(row.id)}>
          在时间线定位
        </button>{" "}
        {issuer}
        {result && (
          <button type="button" onClick={() => actions.jump(result.id)}>
            定位返回 · {item.status}
          </button>
        )}
      </div>
      {header ? (
        <GroupCard
          item={{ header, count: header.rows.filter((r) => r.activity).length }}
          actions={actions}
          collapsed={false}
          toggle={() => actions.jump(row.id)}
        />
      ) : (
        <AggregateCard row={row} actions={actions} />
      )}
    </section>
  );
}
function useMarks({ analysis, actions }: Props, window: Interval | null) {
  const { scope } = analysis;
  const [group, set] = useState<{
    scope: typeof scope;
    window: Interval | null;
    marks: Mark[];
  }>();
  const marks =
    group?.scope === scope && group.window === window ? group.marks : [];
  function choose(next: Mark[]) {
    if (next.length > 1) set({ scope, window, marks: next });
    else {
      set(undefined);
      const id = next[0].item.row.id;
      if (actions.selected !== id) actions.select(id);
    }
  }
  return { marks, choose };
}
function Nearby({ marks, choose }: ReturnType<typeof useMarks>) {
  if (marks.length <= 1) return null;
  return (
    <Pages
      items={marks}
      render={(m) => (
        <li key={JSON.stringify([m.item.row.id, m.at, m.link])}>
          <button type="button" onClick={() => choose([m])}>
            {markLabel(m)}
          </button>
        </li>
      )}
    />
  );
}
export function AgentSwimlane(props: Props) {
  const { analysis, actions, selectRange } = props;
  const { scope, laneItems } = analysis;
  const lanes = useMemo(
    () => buildLanes(scope.agents, laneItems),
    [scope.agents, laneItems],
  );
  const domain = scope.range ?? analysis.domain;
  const [zoom, setZoom] = useState<{ domain: Interval; window: Interval }>();
  const window = zoom && zoom.domain === domain ? zoom.window : domain;
  const { marks, choose } = useMarks(props, window);
  const selected = analysis.byId.get(actions.selected);
  return (
    <section className="agent-swimlane">
      {domain && window && (
        <SwimlaneControls
          domain={domain}
          window={window}
          change={(span) => setZoom({ domain, window: span })}
          selectRange={(span) => {
            setZoom(undefined);
            selectRange(span);
          }}
        />
      )}
      <div className="lane-legend">
        <span>轮次</span>
        <span>委派 → / 执行 ↘ / 回报 ↖ / 返回 ←</span>
        <span>工具与 Hook</span>
        <span>显式等待</span>◆ 单点 · ▷ 缺结束 · ◁ 缺开始 · ⚠ 冲突 · 数字可展开
      </div>
      <VirtualLanes
        lanes={lanes}
        window={window}
        actions={actions}
        thread={
          scope.agents.length === 1
            ? scope.agents[0].threadId
            : selected?.agent.threadId
        }
        choose={choose}
      />
      <Nearby marks={marks} choose={choose} />
      <Selected analysis={analysis} actions={actions} />
    </section>
  );
}
