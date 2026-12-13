import type { ActivityKind } from "../../lib/trajectory/index.ts";
import type {
  AggregateGroup,
  AggregateRow,
} from "../../lib/trajectory/aggregate/model.ts";
type Kind = ActivityKind | "event/token-usage" | "event/communication";
export const kinds: Record<Kind, string> = {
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
}
export const initialFilters: Filters = { agent: "", kind: "", turn: "" };
export type Item =
  | { id: string; header: AggregateGroup; count: number }
  | { id: string; row: AggregateRow };
function ownTurn(group: AggregateGroup, filters: Filters) {
  return (
    group.root &&
    !filters.kind &&
    (!filters.agent || filters.agent === group.agent.threadId)
  );
}
export function filtered(
  groups: AggregateGroup[],
  filters: Filters,
  collapsed: Set<string>,
) {
  const items: Item[] = [];
  for (const group of groups) {
    if (filters.turn && filters.turn !== group.id) continue;
    const visible = group.rows.filter(
      (row) =>
        (!filters.agent || row.agent.threadId === filters.agent) &&
        (!filters.kind ||
          (row.activity && eventKind(row.activity) === filters.kind)),
    );
    const own = ownTurn(group, filters);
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
