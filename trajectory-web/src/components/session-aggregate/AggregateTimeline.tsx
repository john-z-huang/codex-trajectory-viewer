import { useCallback, useLayoutEffect, useRef, useMemo, useState } from "react";
import { useVirtualWindow } from "../../hooks/useVirtualWindow.ts";
import type { AggregateSnapshot } from "./store.ts";
import { useAnalysis, instant } from "./analysis.ts";
import { AggregateSummary } from "./AggregateSummary.tsx";
import { AgentSwimlane } from "./AgentSwimlane.tsx";
import {
  initialFilters,
  kinds,
  groupLabel,
  filtered,
  type Filters,
  type Item,
} from "./filters.ts";
import {
  AggregateCard,
  GroupCard,
  type CardActions,
} from "./AggregateCard.tsx";
type Props = Pick<
  CardActions,
  "active" | "model" | "onOpenSession" | "tabId"
> & { snapshot: AggregateSnapshot };

interface ControlProps {
  model: Props["model"];
  filters: Filters;
  change: (value: Filters) => void;
}
function AgentSelector({ model, filters, change }: ControlProps) {
  return (
    <label>
      代理
      <select
        value={filters.agent}
        onChange={(e) => change({ ...filters, agent: e.target.value })}
      >
        <option value="">全部代理</option>
        {filters.agent && !model.graph.agents.has(filters.agent) && (
          <option value={filters.agent}>
            已选代理暂不可用 · {filters.agent}
          </option>
        )}
        {[...model.graph.agents.values()].map((a) => (
          <option key={a.threadId} value={a.threadId}>
            {a.label.endsWith(a.threadId)
              ? a.label
              : a.label + " · " + a.threadId}
          </option>
        ))}
      </select>
    </label>
  );
}
function Controls({ model, filters, change }: ControlProps) {
  return (
    <div className="aggregate-filters" role="group" aria-label="筛选聚合轨迹">
      <AgentSelector model={model} filters={filters} change={change} />
      <label>
        事件类型
        <select
          value={filters.kind}
          onChange={(e) => change({ ...filters, kind: e.target.value })}
        >
          <option value="">全部类型</option>
          {Object.entries(kinds).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        根轮次
        <select
          value={filters.turn}
          onChange={(e) => change({ ...filters, turn: e.target.value })}
        >
          <option value="">全部轮次</option>
          {filters.turn && !model.groups.some((g) => g.id === filters.turn) && (
            <option value={filters.turn}>已选轮次暂不可用</option>
          )}
          {model.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {groupLabel(g)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" onClick={() => change(initialFilters)}>
        清除筛选
      </button>
    </div>
  );
}
function useCollapsedGroups() {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const toggle = (id: string) =>
    setCollapsed((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return { collapsed, toggle };
}
function useReading(props: Props) {
  const [filters, setFilters] = useState(initialFilters);
  const [lanes, setLanes] = useState(false);
  const analysis = useAnalysis(props.snapshot, filters);
  const { collapsed, toggle } = useCollapsedGroups();
  const [selected, setSelected] = useState("");
  const [target, setTarget] = useState<{ id: string } | null>(null);
  const items = useMemo(
    () => filtered(props.model.groups, analysis.ids, collapsed),
    [props.model, analysis.ids, collapsed],
  );
  const actions: CardActions = {
    ...props,
    selected,
    select: (id) => setSelected((old) => (old === id ? "" : id)),
    jump: (id) => {
      setTarget({ id });
      setLanes(false);
      setSelected(id);
      if (!items.some((item) => item.id === id)) {
        const group = analysis.byId.get(id)?.groupId;
        if (group && collapsed.has(group)) toggle(group);
        if (!analysis.ids.has(id))
          setFilters(
            analysis.laneIds.has(id)
              ? { ...filters, agent: "" }
              : initialFilters,
          );
      }
    },
  };
  return {
    target,
    setTarget,
    filters,
    setFilters,
    collapsed,
    toggle,
    items,
    actions,
    analysis,
    lanes,
    setLanes,
  };
}
type Reading = ReturnType<typeof useReading>;
function Row({ item, state }: { item: Item; state: Reading }) {
  if ("row" in item)
    return <AggregateCard row={item.row} actions={state.actions} />;
  return (
    <GroupCard
      item={item}
      actions={state.actions}
      collapsed={state.collapsed.has(item.id)}
      toggle={() => state.toggle(item.id)}
    />
  );
}
function useRows(state: Reading) {
  const panel = useRef<HTMLDivElement>(null);
  const getScrollElement = useCallback(() => panel.current, []);
  const itemKeys = useMemo(
    () => state.items.map((item) => item.id),
    [state.items],
  );
  const view = useVirtualWindow({
    itemKeys,
    getScrollElement,
    enabled: state.actions.active,
    estimatedHeight: 106,
    overscanPx: 500,
    maxItems: 60,
  });
  useLayoutEffect(() => {
    if (!state.target || !state.actions.active) return;
    const index = itemKeys.indexOf(state.target.id);
    if (index < 0) return;
    // 等待筛选前的测量锚点恢复完毕，再滚到新列表的目标位置。
    let frame = requestAnimationFrame(() => {
      view.scrollToIndex(index);
      frame = requestAnimationFrame(() => {
        const button = panel.current?.querySelector<HTMLButtonElement>(
          '[data-virtual-index="' +
            index +
            '"] :is(.aggregate-open, .aggregate-group > button)',
        );
        state.setTarget(null);
        button?.focus({ preventScroll: true });
        button?.scrollIntoView({ block: "center" });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [itemKeys, state.target, state.actions.active, view.scrollToIndex]);
  return { panel, view };
}
function TimelineList({ state }: { state: Reading }) {
  const { panel, view } = useRows(state);
  const { start, end, offsetTop, offsetBottom } = view.range;
  useLayoutEffect(() => {
    if (!state.target) view.scrollToTop();
  }, [state.filters, view.scrollToTop]);
  return (
    <div
      ref={panel}
      className="aggregate-viewport"
      tabIndex={0}
      aria-label="跨代理时间线"
      role="region"
    >
      <section ref={view.listRef} role="list">
        <div aria-hidden="true" style={{ height: offsetTop }} />
        {state.items.slice(start, end).map((item, i) => (
          <div
            role="listitem"
            data-virtual-index={start + i}
            data-virtual-key={item.id}
            ref={(node) => view.registerItem(item.id, node)}
            key={item.id}
          >
            <Row item={item} state={state} />
          </div>
        ))}
        <div aria-hidden="true" style={{ height: offsetBottom }} />
      </section>
      {!state.items.length && <p>当前已读取的记录中没有符合筛选条件的活动。</p>}
    </div>
  );
}
function ViewControls({ state }: { state: Reading }) {
  const { filters, setFilters, lanes, setLanes, actions, analysis } = state;
  const id = actions.selected;
  const timeline = () =>
    id && analysis.laneIds.has(id) ? actions.jump(id) : setLanes(false);
  return (
    <div className="analysis-tabs" role="group" aria-label="轨迹视图">
      <button type="button" aria-pressed={!lanes} onClick={timeline}>
        全局时间线
      </button>
      <button type="button" aria-pressed={lanes} onClick={() => setLanes(true)}>
        并行泳道
      </button>
      {filters.range && (
        <button
          type="button"
          onClick={() => setFilters({ ...filters, range: undefined })}
        >
          {instant(filters.range.start)} 至 {instant(filters.range.end)} ·
          清除时间选区 ×
        </button>
      )}
    </div>
  );
}
export function AggregateTimeline(props: Props) {
  const state = useReading(props);
  const { analysis, actions, filters, setFilters } = state;
  return (
    <>
      <Controls model={props.model} filters={filters} change={setFilters} />
      <AggregateSummary analysis={analysis} actions={actions} />
      <ViewControls state={state} />
      {state.lanes ? (
        <AgentSwimlane
          analysis={analysis}
          actions={actions}
          selectRange={(range) => setFilters({ ...filters, range })}
        />
      ) : (
        <TimelineList state={state} />
      )}
    </>
  );
}
