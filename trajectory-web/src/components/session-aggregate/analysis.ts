import { useMemo } from "react";
import {
  executionSegments,
  forRootTurn,
  extent,
  type Segment,
} from "../../lib/trajectory/analysis/segments.ts";
import { buildTokenIndex } from "../../lib/trajectory/analysis/token-usage.ts";
import {
  metrics,
  selectAgent,
  type Scope,
} from "../../lib/trajectory/analysis/metrics.ts";
import type { AggregateSnapshot } from "./store.ts";
import { matches, type Filters } from "./filters.ts";

function indexData(snapshot: AggregateSnapshot) {
  const { model, agents, limit } = snapshot;
  const items = executionSegments(model);
  const missing = new Set(
    agents
      .filter((s) => !s.data || (!s.agent.sessionId && !s.hasHistory))
      .map((s) => s.agent.threadId),
  );
  const partial =
    !!limit ||
    !!model.warnings.length ||
    agents.some(
      (s) => !s.done || s.error || s.agent.reason || s.warnings.length,
    );
  const ordered = [...model.graph.agents.values()].sort(
    (a, b) => a.depth - b.depth || a.threadId.localeCompare(b.threadId),
  );
  const times = extent(items);
  return {
    all: items,
    byId: new Map(items.map((s) => [s.row.id, s])),
    ordered,
    missing,
    partial,
    tokens: buildTokenIndex(model),
    domain: times && { ...times, end: times.end + 1 },
  };
}
function scopeAgents(
  analysis: ReturnType<typeof indexData>,
  filters: Filters,
  items: Segment[],
) {
  if (filters.agent) return analysis.ordered;
  if (!filters.kind && !filters.turn && !filters.range) return analysis.ordered;
  const present = new Set(
    items.flatMap((item) => [
      item.agent.threadId,
      item.row.agent.threadId,
      item.replyTo?.threadId,
    ]),
  );
  return analysis.ordered.filter((a) => present.has(a.threadId));
}
export function useAnalysis(snapshot: AggregateSnapshot, filters: Filters) {
  const analysis = useMemo(() => indexData(snapshot), [snapshot]);
  return useMemo(() => {
    const source = filters.turn ? analysis.all.map(forRootTurn) : analysis.all;
    const shared = { ...filters, agent: "" };
    const items = source.filter((s) => matches(s, shared));
    const agents = scopeAgents(analysis, filters, items);
    const base: Scope = {
      items,
      agents,
      missing: analysis.missing,
      range: filters.range,
      tokens: analysis.tokens,
    };
    const scope = filters.agent ? selectAgent(base, filters.agent) : base;
    // 来源筛选控制时间线和计次。泳道还需要其他线程记录的委派与回报。
    const ids = new Set(scope.items.map((s) => s.row.id));
    const laneItems = filters.agent
      ? items.filter(
          (item) =>
            ids.has(item.row.id) ||
            (item.target ?? item.replyTo)?.threadId === filters.agent,
        )
      : items;
    return {
      ...analysis,
      scope,
      ids,
      laneItems,
      laneIds: filters.agent ? new Set(laneItems.map((s) => s.row.id)) : ids,
      totals: metrics(scope),
    };
  }, [analysis, filters]);
}
export type Analysis = ReturnType<typeof useAnalysis>;
export function duration(ms: number | null) {
  if (ms === null) return "未知";
  if (ms < 1000) return ms + " ms";
  return Number((ms / 1000).toFixed(3)).toLocaleString("zh-CN") + " s";
}
export function clock(ms: number) {
  return new Date(ms).toISOString().slice(11, 23);
}
export function instant(ms: number) {
  return new Date(ms).toISOString().replace("T", " ");
}
