// Adapted from T3 Code ed917ee4b86d MessagesTimeline.logic.ts and
// orchestrationTimingCopy.ts (MIT, see public/third-party/t3code-LICENSE.txt).
import {
  interactiveRequest,
  messagePhase,
  precedingWork,
} from "./turn-replies.ts";
import { distinct } from "../trajectory/lifecycle.ts";
import type { TaskNode, TaskTurn } from "./types.ts";
import { summarizeWork, workEntry, type WorkEntry } from "./work-log.ts";

export type ConversationRow =
  | { kind: "message"; node: TaskNode }
  | { kind: "entry"; entry: WorkEntry }
  | { kind: "group"; entries: WorkEntry[]; summary: string; elapsed?: string };

export function formatDuration(ms?: number | null) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return;
  if (ms < 1000) return Math.round(ms) + " 毫秒";
  if (ms < 10000) return Math.round(ms / 100) / 10 + " 秒";
  const total = Math.round(ms / 1000);
  if (total < 60) return total + " 秒";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [
    hours && hours + " 小时",
    minutes && minutes + " 分",
    seconds && seconds + " 秒",
  ]
    .filter(Boolean)
    .join(" ");
}

export function needsAttention(node: TaskNode) {
  const item = node.activity;
  return Boolean(
    item?.error ||
    item?.inference ||
    item?.warnings.length ||
    ["失败", "已中断", "已拒绝", "已取消", "状态冲突", "进行中"].includes(
      item?.status ?? "",
    ) ||
    node.events.some((e) => e.entry.warning || e.ambiguousIdentity),
  );
}

function metadata(node: TaskNode) {
  if (node.kind !== "context" || needsAttention(node)) return false;
  const type = node.events[0].facts.type;
  return (
    (node.activity?.kind === "context" && type !== "compacted") ||
    ["token_count", "token_usage_record", "thread_settings_applied"].includes(
      type,
    )
  );
}

function foldable(entry: WorkEntry, covered: boolean) {
  const { node, action } = entry;
  if (
    node.children.length ||
    needsAttention(node) ||
    action === "plan" ||
    interactiveRequest(node)
  )
    return false;
  if (node.kind === "answer")
    return covered && messagePhase(node) !== "final_answer";
  return (
    node.kind === "tool" ||
    node.kind === "reasoning" ||
    node.activity?.kind === "hook"
  );
}

function addWork(
  rows: ConversationRow[],
  entries: WorkEntry[],
  settled: boolean,
) {
  if (!entries.length) return;
  if (!settled && entries.length === 1 && entries[0].action !== "thought") {
    rows.push({ kind: "entry", entry: entries[0] });
    return;
  }
  rows.push({ kind: "group", entries, summary: summarizeWork(entries) });
}

function standalone(entry: WorkEntry): ConversationRow {
  const { node } = entry;
  return node.kind === "request" || node.kind === "answer"
    ? { kind: "message", node }
    : { kind: "entry", entry };
}

function splitTurn(turn: TaskTurn) {
  const visible: TaskNode[] = [];
  const context: TaskNode[] = [];
  for (const node of turn.nodes) {
    if (metadata(node)) context.push(node);
    else visible.push(node);
  }
  return { visible, context };
}

// A prompt, visible reply, failure, or delegation ends the current segment.
// A partial or interrupted turn must keep its last recorded step visible.
export function conversationRows(turn: TaskTurn, cwd?: string | null) {
  const rows: ConversationRow[] = [];
  const { visible, context } = splitTurn(turn);
  const covered = precedingWork(turn, visible);
  let pending: WorkEntry[] = [];
  for (const node of visible) {
    const entry = workEntry(node, cwd);
    if (foldable(entry, covered.has(node))) {
      pending.push(entry);
      continue;
    }
    addWork(rows, pending, !!pending.length && covered.has(pending[0].node));
    pending = [];
    rows.push(standalone(entry));
  }
  finish(rows, pending, { covered, durationMs: turn.model.durationMs });
  return { rows, context };
}

function finish(
  rows: ConversationRow[],
  pending: WorkEntry[],
  {
    covered,
    durationMs,
  }: { covered: Set<TaskNode>; durationMs: number | null },
) {
  const last = pending.pop();
  addWork(rows, pending, false);
  if (last) rows.push({ kind: "entry", entry: last });
  for (const row of rows) {
    if (row.kind === "group" && covered.has(row.entries[0].node)) {
      row.elapsed = formatDuration(durationMs);
      break;
    }
  }
}

export function turnFields(turn: TaskTurn) {
  const field = (key: "model" | "reasoningEffort") =>
    distinct(turn.model.events.map((e) => e.facts[key])).join(" / ");
  return [field("model"), field("reasoningEffort")].filter(Boolean).join(" · ");
}
