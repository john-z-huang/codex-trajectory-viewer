import { localTitle } from "./local-presentation.ts";
import { overlap, union, sumMs } from "./trajectory/analysis/intervals.ts";
import { detailRequestScheduler } from "./detail-request-scheduler.ts";
import { agentActivityKindLabel } from "./agent-activity.ts";
import type { HistoryPage, HistoryTurn, Activity } from "../types/api.ts";

async function fetchPage(id: string, signal: AbortSignal, cursor?: string) {
  const url =
    "/api/sessions/" +
    encodeURIComponent(id) +
    (cursor ? "?" + new URLSearchParams({ cursor }) : "");
  const response = await fetch(url, { signal, cache: "no-store" });
  signal.throwIfAborted();
  if (!response.ok) {
    const failure = await Promise.resolve()
      .then(() => response.json())
      .catch(() => null);
    throw new Error(failure?.error || `会话读取失败（${response.status}）`);
  }
  const data = await response.json();
  signal.throwIfAborted();

  if (
    data.summary?.id !== id ||
    data.thread?.id !== data.summary.threadId ||
    !Array.isArray(data.turns)
  )
    throw new Error("无效的会话详情");
  return data as HistoryPage;
}
type LocalHistory = NonNullable<HistoryPage["localHistory"]>;
function incomplete(history?: LocalHistory, fallback?: string) {
  if (!history || history.status === "unavailable") return history;
  return {
    ...history,
    status: "partial",
    reason: history.reason || fallback || "部分页面缺少本地历史",
  };
}
function mergeLocal(current: HistoryPage, older: HistoryPage) {
  const a = current.localHistory,
    b = older.localHistory;
  if (!a || !b) return { localHistory: incomplete(a ?? b) };
  if (b.status === "unavailable")
    return { localHistory: incomplete(a, b.reason) };
  if (a.status === "unavailable")
    return { localHistory: incomplete({ ...b, reason: a.reason }) };
  if (a.revision && b.revision && a.revision !== b.revision)
    throw new Error("本地历史已变化，请刷新");
  return { localHistory: combineLocal(a, b) };
}
function combineLocal(a: LocalHistory, b: LocalHistory) {
  const complete =
    a.status === "complete" &&
    b.status === "complete" &&
    a.revision &&
    b.revision;
  return {
    revision: a.revision ?? b.revision,
    status: complete ? "complete" : "partial",
    reason: complete ? "" : a.reason || b.reason || "部分页面缺少本地历史",
    records: [...a.records, ...b.records].sort(
      (x, y) => x.sequence - y.sequence,
    ),
  };
}
export function prepend(
  current: HistoryPage,
  older: HistoryPage,
  seen: ReadonlySet<string>,
): HistoryPage {
  if (
    current.thread.id !== older.thread.id ||
    current.itemsRevision !== older.itemsRevision ||
    (older.nextCursor && seen.has(older.nextCursor))
  )
    throw new Error("历史已变化或游标重复，请刷新");
  const ids = new Set(current.turns.map((t) => t.id));
  return {
    ...current,
    ...mergeLocal(current, older),
    relationsIncomplete:
      current.relationsIncomplete || older.relationsIncomplete,
    relatedSessions: [
      ...new Map(
        [
          ...(current.relatedSessions ?? []),
          ...(older.relatedSessions ?? []),
        ].map((session) => [session.id, session]),
      ).values(),
    ],
    turns: [...older.turns.filter((t) => !ids.has(t.id)), ...current.turns],
    nextCursor: older.nextCursor,
  };
}
export const labels: Record<string, string> = {
  userMessage: "用户",
  hookPrompt: "钩子提示",
  agentMessage: "助手",
  reasoning: "推理摘要",
  plan: "计划",
  commandExecution: "命令执行",
  fileChange: "文件改动",
  mcpToolCall: "MCP 工具",
  dynamicToolCall: "动态工具",
  collabAgentToolCall: "代理协作",
  subAgentActivity: "代理活动",
  webSearch: "网络搜索",
  functionCallOutput: "工具结果",
  contextCompaction: "上下文压缩",
  imageView: "查看图片",
  imageGeneration: "生成图片",
  sleep: "等待",
  enteredReviewMode: "进入审查",
  exitedReviewMode: "结束审查",
};
export function label(item: Activity) {
  if (item.type === "localHistory") return localTitle(item);
  return Object.hasOwn(labels, item.type) ? labels[item.type] : item.type;
}
export const text = (v: unknown) => (typeof v === "string" ? v : "");
export const pretty = (v: unknown) => JSON.stringify(v, null, 2);
function matchesQuery(item: Activity, query: string) {
  return (
    (item.type === "subAgentActivity" &&
      agentActivityKindLabel(item.kind).includes(query)) ||
    (label(item) + " " + JSON.stringify(item)).toLowerCase().includes(query)
  );
}
export function filtered(turns: HistoryTurn[], query: string, kind: string) {
  const q = query.trim().toLowerCase();
  if (!q && !kind) return turns;
  return turns.flatMap((t) => {
    const matchesTurn = !q || t.id.toLowerCase() === q;
    if (matchesTurn && !kind) return [t];
    const items = t.items.filter(
      (item) =>
        (!kind || item.type === kind) &&
        (matchesTurn ||
          matchesQuery(item, q) ||
          t.matchedRecords?.[item.id]?.some((row) => matchesQuery(row, q))),
    );
    return items.length ? [{ ...t, items }] : [];
  });
}
export function duration(item: Activity) {
  if (typeof item.durationMs === "number" && item.durationMs >= 0)
    return item.durationMs;
  if (
    item.startedAtMs != null &&
    item.completedAtMs != null &&
    item.completedAtMs >= item.startedAtMs
  )
    return item.completedAtMs - item.startedAtMs;
  return null;
}

export function withTimes(turn: HistoryTurn, item: Activity) {
  const times = turn.itemTimes?.[item.id];
  return times
    ? {
        ...item,
        startedAtMs: times.startedAtMs ?? item.startedAtMs,
        completedAtMs: times.completedAtMs ?? item.completedAtMs,
      }
    : item;
}
export function timing(items: Activity[]) {
  const tools = items.filter((i) =>
    [
      "commandExecution",
      "mcpToolCall",
      "dynamicToolCall",
      "fileChange",
      "collabAgentToolCall",
    ].includes(i.type),
  );

  const spans = tools.flatMap((i) =>
    i.startedAtMs != null &&
    i.completedAtMs != null &&
    i.completedAtMs >= i.startedAtMs
      ? [{ start: i.startedAtMs, end: i.completedAtMs }]
      : [],
  );
  const times = tools.map(duration).filter((ms) => ms != null);
  const complete = spans.length === tools.length && spans.length > 0;
  const { peak, ranges } = overlap(spans);
  return {
    count: tools.length,
    known: times.length,
    total: times.length ? times.reduce((a, b) => a + b, 0) : null,
    busy: complete ? sumMs(union(spans)) : null,
    peak: complete ? peak : null,
    ranges,
    parallel: complete && tools.length > 1 ? sumMs(ranges) : null,
  };
}

export async function page(
  id: string,
  signal: AbortSignal,
  { cursor, active = true }: { cursor?: string; active?: boolean } = {},
) {
  signal.throwIfAborted();
  const task = detailRequestScheduler.enqueue(
    () => fetchPage(id, signal, cursor),
    { priority: Number(active) },
  );
  signal.addEventListener("abort", task.cancel, { once: true });
  try {
    return await task.promise;
  } finally {
    signal.removeEventListener("abort", task.cancel);
  }
}
