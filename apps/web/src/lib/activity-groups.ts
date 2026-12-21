import type { Activity, HistoryTurn } from "../types/api.ts";
import { label, text, withTimes } from "./history.ts";

// 仅在同一轮内合并相邻的同类工作。消息、审查边界和未知类型保留独立位置。
const families = new Map([
  ["reasoning", "推理与计划"],
  ["plan", "推理与计划"],
  ["commandExecution", "工具活动"],
  ["fileChange", "工具活动"],
  ["mcpToolCall", "工具活动"],
  ["dynamicToolCall", "工具活动"],
  ["functionCallOutput", "工具活动"],
  ["webSearch", "工具活动"],
  ["imageView", "工具活动"],
  ["imageGeneration", "工具活动"],
  ["collabAgentToolCall", "代理活动"],
  ["subAgentActivity", "代理活动"],
]);
const phases = new Map([
  ["commentary", "进度说明"],
  ["partial_answer", "部分答复"],
  ["final_answer", "最终答复"],
]);

function standaloneCategory(item: Activity) {
  if (item.type === "userMessage") return "用户输入";
  if (item.type === "agentMessage")
    return phases.get(text(item.phase)) ?? "助手消息";
  return label(item);
}

interface ItemGroup {
  id: string;
  number: number;
  family: string | undefined;
  category: string;
  items: Activity[];
}

export function groupItems(items: readonly Activity[]) {
  const groups: ItemGroup[] = [];
  for (const item of items) {
    const family = families.get(item.type);
    const last = groups.at(-1);
    if (family && last?.family === family) {
      last.items.push(item);
    } else {
      groups.push({
        // 以整组第一项为锚点，筛选隐藏它后仍沿用同一个组 ID。
        id: item.id,
        number: groups.length + 1,
        family,
        category: family ?? standaloneCategory(item),
        items: [item],
      });
    }
  }
  return groups;
}

function spanMs(turn: HistoryTurn, items: Activity[]) {
  let start = Infinity;
  let end = -Infinity;
  for (const item of items) {
    const { startedAtMs, completedAtMs } = withTimes(turn, item);
    if (
      startedAtMs == null ||
      completedAtMs == null ||
      completedAtMs < startedAtMs
    )
      return null;
    start = Math.min(start, startedAtMs);
    end = Math.max(end, completedAtMs);
  }
  return end - start;
}

export function activityCounts(items: Activity[]) {
  const counts = new Map<string, number>();
  let failed = 0;
  for (const item of items) {
    const name = label(item);
    counts.set(name, (counts.get(name) ?? 0) + 1);
    if (item.status === "failed") failed++;
  }
  return { counts, failed };
}

// filtered 保留原条目引用。先分组后取交集，隐藏中间消息不会改变组号或合并两侧工作。
export function visibleGroups(groups: ItemGroup[], turn: HistoryTurn) {
  const visible = new Set(turn.items);
  return groups.flatMap((group) => {
    const items = group.items.filter((item) => visible.has(item));
    if (!items.length) return [];
    return [
      {
        id: group.id,
        number: group.number,
        category: group.category,
        total: group.items.length,
        items,
        spanMs: items.length > 1 ? spanMs(turn, items) : null,
        ...activityCounts(items),
      },
    ];
  });
}

export type ActivityGroup = ReturnType<typeof visibleGroups>[number];
