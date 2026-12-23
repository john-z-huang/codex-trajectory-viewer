import type {
  ThreadItem,
  ThreadTurnsListTurn,
  Thread,
} from "@codex-trajectory/codex-app-server-protocol/v2";
import type { HistoryCompat } from "../codex-app-server-history-compat/index.js";
import { SourceError } from "../codex-app-server-history-compat/location.js";
import {
  object,
  str,
  responseLabels,
  type Supplement,
  type Fields,
} from "../codex-app-server-history-compat/records.js";

function payload(row: Supplement) {
  const p = row.raw.payload;
  return object(p) ? p : {};
}
function message(p: Fields) {
  if (typeof p.message === "string") return p.message;
  if (Array.isArray(p.content))
    return p.content.map((v) => (object(v) ? str(v.text) : "")).join("");
  return str(p.text);
}
function role(p: Fields) {
  if (p.type === "user_message") return "user";
  if (p.type === "agent_message") return "assistant";
  return str(p.role);
}
function messageKey(p: Fields) {
  const sender = role(p);
  if (!["user", "assistant"].includes(sender)) return "";
  const body = message(p);
  return body ? JSON.stringify([sender, body]) : "";
}
function key(item: ThreadItem) {
  if (item.type === "userMessage") return messageKey({ ...item, role: "user" });
  if (item.type === "agentMessage")
    return messageKey({ ...item, role: "assistant" });
  return "";
}
function expected(row: Supplement) {
  const p = payload(row);
  if (row.event === "item_completed" && object(p.item)) return str(p.item.type);
  if (row.event === "function_call_output") return "functionCallOutput";
  if (row.event === "exec_command_end" || row.event === "exec_command_begin")
    return "commandExecution";
  if (row.event === "message")
    return role(p) === "assistant" ? "agentMessage" : "userMessage";
  return row.event;
}
function matchId(row: Supplement, byId: Map<string, ThreadItem>) {
  const p = payload(row);
  if (row.event === "message" && !["user", "assistant"].includes(role(p)))
    return;
  const item = object(p.item) ? p.item : p;
  const id = str(item.id) || str(p.call_id) || str(p.item_id);
  const target = byId.get(id);
  if (
    target &&
    target.type.toLowerCase() ===
      expected(row).replaceAll("_", "").toLowerCase()
  )
    return target;
}
function anchors(items: ThreadItem[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const messages = new Map<string, ThreadItem[]>();
  for (const item of items) {
    const k = key(item);
    if (k) messages.set(k, [...(messages.get(k) ?? []), item]);
  }
  // 原始消息和 UI 事件可能是同一条消息的两种投影。按各自来源逐次匹配，保留重复正文。
  const positions = new Map<string, number>();
  return (row: Supplement) => {
    const direct = matchId(row, byId);
    const p = payload(row);
    const k = messageKey(p);
    if (!k || !["message", "user_message", "agent_message"].includes(row.event))
      return direct;
    const source = row.recordType + ":" + k;
    const offset = positions.get(source) ?? 0;
    positions.set(source, offset + 1);
    return direct ?? messages.get(k)?.[offset];
  };
}
function label(row: Supplement) {
  if (
    row.recordType === "response_item" &&
    Object.hasOwn(responseLabels, row.event)
  )
    return responseLabels[row.event as keyof typeof responseLabels];
  if (row.recordType === "turn_context") return "运行上下文";
  if (row.recordType === "session_meta") return "会话初始状态";
  if (row.recordType === "compacted") return "压缩记录";
  return row.event;
}
function display(row: Supplement) {
  return { ...row, title: label(row) };
}
function unique(row: Supplement, ids: Set<string>) {
  const added = display(row);
  while (ids.has(added.id)) added.id += ":local";
  ids.add(added.id);
  return added;
}
function partition(turn: ThreadTurnsListTurn, rows: Supplement[]) {
  const anchor = anchors(turn.items);
  const before = new Map<string, ReturnType<typeof display>[]>();
  let pending: ReturnType<typeof display>[] = [];
  const matched = new Map<string, Supplement[]>();
  const ids = new Set(turn.items.map((i) => i.id));
  for (const row of rows) {
    const item = anchor(row);
    if (item) {
      const previous = before.get(item.id) ?? [];
      before.set(item.id, previous.concat(pending));
      pending = [];
      matched.set(item.id, [...(matched.get(item.id) ?? []), row]);
    } else {
      pending.push(unique(row, ids));
    }
  }
  return { before, pending, matched };
}
export function mergeTurn(turn: ThreadTurnsListTurn, rows: Supplement[]) {
  const { before, pending, matched } = partition(turn, rows);
  const items: (ThreadItem | ReturnType<typeof display>)[] = [];
  if (!matched.size) {
    const end = pending.findIndex(
      (row) => !["task_started", "turn_context"].includes(row.event),
    );
    for (const entry of pending.splice(0, end < 0 ? pending.length : end))
      items.push(entry);
  }
  for (const item of turn.items) {
    for (const entry of before.get(item.id) ?? []) items.push(entry);
    items.push(item);
  }
  return {
    ...turn,
    items: items.concat(pending),
    matchedRecords: Object.fromEntries(matched),
  };
}

interface Page {
  thread: Thread;
  turns: ThreadTurnsListTurn[];
  cursor: string | null;
  nextCursor: string | null;
  signal: AbortSignal;
}
export class HistoryMerge {
  private pages = new Map<string, { revision: string; seen: string[] }>();
  constructor(private compat?: HistoryCompat) {}
  private remember(key: string, revision: string, seen: string[]) {
    if (this.pages.size >= 128)
      this.pages.delete(this.pages.keys().next().value!);
    this.pages.set(key, { revision, seen });
  }
  private previous(key: string | null) {
    if (!key) return;
    const state = this.pages.get(key);
    if (!state) throw new SourceError("缺少前页本地历史版本，请刷新");
    return state;
  }
  async page({ thread, turns, cursor, nextCursor, signal }: Page) {
    if (!this.compat) return { turns };
    const pageKey = (token: string) => JSON.stringify([thread.id, token]);
    try {
      const previous = this.previous(cursor && pageKey(cursor));
      const ids = turns.map((t) => t.id);
      const result = await this.compat.read({
        id: thread.id,
        path: thread.path,
        turnIds: ids,
        first: !cursor,
        last: !nextCursor,
        seen: previous?.seen,
        signal,
      });
      if (previous && previous.revision !== result.revision)
        throw new SourceError("本地历史已变化，请刷新");
      if (nextCursor)
        this.remember(pageKey(nextCursor), result.revision, [
          ...(previous?.seen ?? []),
          ...ids,
        ]);
      return mergedPage(turns, result);
    } catch (e) {
      signal.throwIfAborted();
      const reason = sourceFailure(e);
      return {
        turns,
        localHistory: { status: "unavailable", reason, records: [] },
      };
    }
  }
}

function mergedPage(
  turns: ThreadTurnsListTurn[],
  result: Awaited<ReturnType<HistoryCompat["read"]>>,
) {
  const merged = turns.map((turn) =>
    mergeTurn(turn, result.selected.get(turn.id) ?? []),
  );
  for (const turn of turns) result.selected.delete(turn.id);
  const records = [...result.selected.values()]
    .flat()
    .sort((a, b) => a.sequence - b.sequence)
    .map(display);
  return {
    turns: merged,
    localHistory: {
      status: result.partial ? "partial" : "complete",
      revision: result.revision,
      records,
      reason: result.partial ? "部分行不完整或无法解析" : "",
    },
  };
}
function sourceFailure(error: unknown) {
  if (error instanceof SourceError) return error.message;
  if (error instanceof Error && "code" in error && error.code === "ENOENT")
    return "找不到本地历史文件或所在目录";
  return "无法读取本地历史文件";
}
