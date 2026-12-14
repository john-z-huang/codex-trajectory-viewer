import { property, isRecord } from "../json-fields.ts";
import { stringify } from "../sqlite-history/fields.ts";
import { projectSubAgentActivity } from "../sqlite-history/subagent-activity.ts";
import type { Facts } from "./types.ts";
import { tokenFields } from "./token-fields.ts";

export function identifier(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}
export function timestamp(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}
function numeric(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}
function text(value: unknown) {
  return value == null ? undefined : stringify(value);
}
function read(value: unknown, ...keys: string[]) {
  for (const key of keys) {
    const field = property(value, key);
    if (field != null) return field;
  }
}
function time(value: unknown, name: "started" | "completed" | "occurred") {
  const ms = numeric(read(value, name + "_at_ms", name + "AtMs"));
  if (ms && ms > 0) return timestamp(ms);
  const seconds = read(value, name + "_at", name + "At");
  if (typeof seconds !== "number") return timestamp(seconds);
  if (seconds > 0) return timestamp(seconds < 1e11 ? seconds * 1000 : seconds);
}
function duration(value: unknown) {
  const ms = numeric(read(value, "duration_ms", "durationMs"));
  if (ms !== undefined) return ms >= 0 ? ms : undefined;
  const wire = property(value, "duration");
  const secs = numeric(property(wire, "secs"));
  if (secs !== undefined)
    return secs * 1000 + (numeric(property(wire, "nanos")) ?? 0) / 1e6;
}
function delegation(value: unknown) {
  return projectSubAgentActivity({
    id: read(value, "event_id", "id"),
    kind: property(value, "kind"),
    model: property(value, "model"),
    agentThreadId: read(value, "agent_thread_id", "agentThreadId"),
    agentPath: read(value, "agent_path", "agentPath"),
    reasoningEffort: read(value, "reasoning_effort", "reasoningEffort"),
  }).activity;
}
function itemBody(value: unknown) {
  const content = read(
    value,
    "text",
    "content",
    "message",
    "summary",
    "summary_text",
  );
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return;
  return (
    content
      .map((part) =>
        typeof part === "string" ? part : identifier(property(part, "text")),
      )
      .filter(Boolean)
      .join("\n") || undefined
  );
}
function fields(value: unknown) {
  const success = property(value, "success");
  const result = property(value, "result");
  const invocation = property(value, "invocation");
  return {
    name: identifier(
      read(value, "name", "tool", "event_name") ??
        read(invocation, "tool", "name"),
    ),
    status: identifier(property(value, "status")),
    exitCode: numeric(read(value, "exit_code", "exitCode")),
    success: typeof success === "boolean" ? success : undefined,
    error: text(property(value, "error") ?? property(result, "Err")),
    arguments: text(
      read(value, "arguments", "input") ?? property(invocation, "arguments"),
    ),
    command: text(property(value, "command")),
    changes: text(read(value, "changes", "diff")),
    stderr: text(property(value, "stderr")),
    output: text(
      read(
        value,
        "aggregated_output",
        "aggregatedOutput",
        "stdout",
        "output",
        "entries",
        "contentItems",
        "result",
      ),
    ),
  };
}
function identity(value: unknown, outer: unknown) {
  const attribution = property(value, "turn_attribution");
  const field = (key: string) =>
    identifier(
      property(value, key) ??
        property(outer, key) ??
        property(attribution, key),
    );
  return {
    threadId: field("thread_id"),
    turnId: field("turn_id") ?? field("thread_turn_id"),
    parentTurnId: field("parent_turn_id"),
    rootTurnId: field("root_turn_id"),
  };
}
function timing(payload: unknown, value: unknown) {
  return {
    occurredAt: time(payload, "occurred"),
    startedAt: time(payload, "started") ?? time(value, "started"),
    endedAt: time(payload, "completed") ?? time(value, "completed"),
    durationMs: duration(value) ?? duration(payload),
  };
}
function activityIds(payload: unknown, value: unknown, run: unknown) {
  return {
    runId: identifier(property(run, "id") ?? property(payload, "run_id")),
    itemId: identifier(property(payload, "item_id") ?? property(value, "id")),
    callId: identifier(
      read(payload, "call_id", "callId") ?? read(value, "call_id", "callId"),
    ),
  };
}
function executionFields(type: string, payload: unknown, value: unknown) {
  const attribution = property(payload, "turn_attribution");
  const field = (key: string) =>
    identifier(property(payload, key) ?? property(attribution, key));
  return {
    messagePhase: identifier(property(value, "phase")),
    messageDelivery: identifier(property(value, "delivery")),
    executionRunId: type.startsWith("hook_") ? undefined : field("run_id"),
    attemptId: field("attempt_id"),
    rolledBackTurns:
      type === "thread_rolled_back"
        ? numeric(property(payload, "num_turns"))
        : undefined,
    promptDropped:
      read(payload, "promptDropped", "prompt_dropped") === true || undefined,
  };
}
function detailFacts(type: string, payload: unknown, outer: unknown): Facts {
  const item = ["item_started", "item_completed"].includes(type)
    ? property(payload, "item")
    : undefined;
  const run = ["hook_started", "hook_completed"].includes(type)
    ? property(payload, "run")
    : undefined;
  const value = run ?? item ?? payload;
  const itemType = identifier(property(item, "type"));
  const ids = identity(payload, outer);
  const agent = [
    "sub_agent_activity",
    "subAgentActivity",
    "SubAgentActivity",
  ].includes(itemType ?? type);
  return {
    type,
    itemType,
    ...ids,
    identityConflict:
      disagrees(ids.turnId, identifier(property(outer, "turn_id"))) ||
      disagrees(ids.threadId, identifier(property(outer, "thread_id"))) ||
      disagrees(
        identifier(property(payload, "call_id")),
        identifier(property(item, "call_id")),
      ),
    ...fields(value),
    ...executionFields(type, payload, value),
    ...tokenFields(type, payload),
    ...timing(payload, value),
    ...activityIds(payload, value, run),
    body: item ? itemBody(item) : undefined,
    delegation: agent ? delegation(value) : undefined,
  };
}

/** 轻量页只带上可识别的关联与阶段字段，仍受原有投影字节预算限制。 */
export function rolloutFacts(record: unknown): Facts {
  const family = identifier(property(record, "type")) ?? "";
  const payload = property(record, "payload") ?? record;
  if (family !== "event_msg" && family !== "response_item")
    return detailFacts(family, payload, record);
  const type = identifier(property(payload, "type"));
  if (type) {
    const facts = detailFacts(type, payload, record);
    if (family === "response_item" && type === "message")
      applyMessage(facts, payload);
    if (type === "web_search_call")
      facts.searchQuery = identifier(
        property(property(payload, "action"), "query"),
      );
    return facts;
  }
  const key = Object.keys(Object(payload))[0] ?? "";
  return detailFacts(key, property(payload, key), record);
}

function applyMessage(facts: Facts, payload: unknown) {
  const role = property(payload, "role");
  if (role === "developer" || role === "system") facts.messageRole = role;
  if (role !== "user") return;
  const metadata = property(
    payload,
    "internal_chat_message_metadata_passthrough",
  );
  const turnId = identifier(property(metadata, "turn_id"));
  if (!turnId) return;
  facts.identityConflict ||= disagrees(facts.turnId, turnId);
  facts.turnId ??= turnId;
  facts.taggedUserMessage = true;
}

function payloadOf(row: unknown) {
  const json = property(row, "item_json");
  if (typeof json !== "string") return json;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}
function rowIdentity(row: unknown, table: string, facts: Facts) {
  const id = identifier(property(row, "id"));
  const ids = identity(row, row);
  const turnId = ids.turnId ?? (table === "thread_turns" ? id : undefined);
  const rowItem = identifier(property(row, "item_id"));
  const call = identifier(property(row, "call_id"));
  return {
    ...ids,
    threadId: ids.threadId ?? facts.threadId,
    turnId: turnId ?? facts.turnId,
    itemId:
      table === "thread_items" ? (rowItem ?? id ?? facts.itemId) : undefined,
    callId: call ?? facts.callId,
    identityConflict:
      facts.identityConflict ||
      [
        [ids.threadId, facts.threadId],
        [turnId, facts.turnId],
        [call, facts.callId],
        [rowItem, facts.itemId],
      ].some(([a, b]) => disagrees(a, b)),
  };
}
function disagrees(a?: string, b?: string) {
  return Boolean(a && b && a !== b);
}
// SQLite 委派必须先验证所有别名，再选取值。活动自身的 id 不代表历史 item_id。
function sqliteAgentIdentity(row: unknown, item: unknown, facts: Facts) {
  const records = [
    row,
    item,
    property(row, "turn_attribution"),
    property(item, "turn_attribution"),
  ].filter(isRecord);
  let conflict = !!facts.identityConflict;
  function id(...keys: string[]) {
    const values = records
      .flatMap((record) => keys.map((key) => record[key]))
      .filter((value) => value != null);
    if (new Set(values).size > 1) conflict = true;
    return identifier(values[0]);
  }
  id("agent_thread_id", "agentThreadId");
  const threadId = id("thread_id", "threadId", "thread_id_str", "thread_uuid");
  const turnId = id("turn_id", "turnId", "thread_turn_id", "threadTurnId");
  const itemId = id("item_id", "itemId") ?? identifier(property(row, "id"));
  const callId = id("call_id", "callId");
  return { threadId, turnId, itemId, callId, identityConflict: conflict };
}
export function sqliteFacts(row: unknown, table: string): Facts {
  const item = table === "thread_items";
  const value = item ? payloadOf(row) : row;
  const type = item
    ? (identifier(property(value, "type")) ??
      identifier(property(row, "item_type")))
    : table;
  const facts = detailFacts(type ?? "unknown", value, row);
  return {
    ...facts,
    ...(facts.delegation
      ? sqliteAgentIdentity(row, value, facts)
      : rowIdentity(row, table, facts)),
    startedAt: time(row, "started") ?? facts.startedAt,
    endedAt: time(row, "completed") ?? facts.endedAt,
    durationMs: duration(row) ?? facts.durationMs,
    delegation: isRecord(value) ? facts.delegation : undefined,
  };
}
