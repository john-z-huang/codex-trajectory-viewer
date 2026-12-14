import type { ActivityKind } from "../../lib/trajectory/index.ts";
import {
  inRange,
  type Segment,
} from "../../lib/trajectory/analysis/segments.ts";
import type { Interval } from "../../lib/trajectory/analysis/intervals.ts";
import type {
  AggregateGroup,
  AggregateRow,
} from "../../lib/trajectory/aggregate/model.ts";
type Kind = ActivityKind | "event/token-usage" | "event/communication" | "turn";
export const kinds: Record<Kind, string> = {
  turn: "轮次",
  "event/token-usage": "Token 记录",
  "event/communication": "代理间通信",
  user: "用户消息",
  assistant: "助手答复",
  reasoning: "推理",
  tool: "工具",
  file: "文件变更",
  hook: "Hook",
  delegation: "代理协作",
  context: "上下文",
  unknown: "其他记录",
};
export function eventKind(
  activity: NonNullable<AggregateRow["activity"]>,
): Kind {
  const type = activity.display.filterType;
  if (type === "event/token-usage" || type === "event/communication")
    return type;
  return activity.kind;
}
export interface Filters {
  agent: string;
  kind: string;
  turn: string;
  range?: Interval;
}
export const initialFilters: Filters = { agent: "", kind: "", turn: "" };
export type Item =
  | { id: string; header: AggregateGroup; count: number }
  | { id: string; row: AggregateRow };
function matchesKind(item: Segment, query: string) {
  const kind = item.row.activity ? eventKind(item.row.activity) : "turn";
  return query === kind || (query === "tool" && !!item.tool);
}
export function matches(item: Segment, filters: Filters) {
  if (filters.agent && item.row.agent.threadId !== filters.agent) return false;
  if (filters.turn && item.groupId !== filters.turn) return false;
  if (filters.kind && !matchesKind(item, filters.kind)) return false;
  return !filters.range || inRange(item, filters.range);
}
export function filtered(
  groups: AggregateGroup[],
  ids: Set<string>,
  collapsed: Set<string>,
) {
  const items: Item[] = [];
  for (const group of groups) {
    const visible = group.rows.filter((row) => ids.has(row.id));
    const own = ids.has(group.id);
    if (!visible.length && !own) continue;
    items.push({
      id: group.id,
      header: group,
      count: visible.filter((row) => row.activity).length,
    });
    if (!collapsed.has(group.id))
      for (const row of visible) items.push({ id: row.id, row });
  }
  return items;
}
export function groupLabel(group: AggregateGroup) {
  return group.root
    ? [group.root.title, group.root.turnId].filter(Boolean).join(" · ")
    : "未归属 · " + group.agent.label;
}
