import { property } from "../../lib/json-fields.ts";
import type { SessionEvidenceEvent } from "../session-evidence/index.ts";

function identifier(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function detail(event: SessionEvidenceEvent) {
  const record = event.entry.record;
  const payload = property(record, "payload");
  const type = identifier(property(payload, "type"));
  if (property(record, "type") !== "event_msg")
    return { type: type ?? identifier(property(record, "type")), payload };
  const key = type ?? Object.keys(Object(payload))[0];
  return { type: key, payload: type ? payload : property(payload, key) };
}

export function isCompletionEvent(event: SessionEvidenceEvent): boolean {
  const type = detail(event).type ?? "";
  return (
    type === "item_completed" ||
    type.endsWith("_end") ||
    type.endsWith("_complete") ||
    type.endsWith("_completed")
  );
}

function identities(event: SessionEvidenceEvent) {
  const { type, payload } = detail(event);
  const item = property(payload, "item");
  const keys: string[] = hookRunKeys(type, payload);
  const itemId =
    identifier(property(item, "id")) ??
    identifier(property(payload, "item_id")) ??
    identifier(property(payload, "id"));
  const callId = identifier(property(payload, "call_id"));
  if (itemId) keys.push(`item:${itemId}`);
  if (callId) keys.push(`call:${callId}`);
  if (itemId && isCallItem(item)) keys.push(`call:${itemId}`);
  if (event.source === "sqlite") {
    const id = identifier(property(event.entry.rawValue, "item_id"));
    if (id) keys.push(`item:${id}`);
  }
  return {
    event,
    keys: [...new Set(keys)].map((key) => `${event.turnId ?? ""}:${key}`),
    phase: `${event.source}:${type ?? event.entry.kind}`,
  };
}

type Evidence = ReturnType<typeof identities>;
function hookRunKeys(
  type: string | null | undefined,
  payload: unknown,
): string[] {
  if (type !== "hook_started" && type !== "hook_completed") return [];
  const id = identifier(property(property(payload, "run"), "id"));
  return id ? [`hook:${id}`] : [];
}
function isCallItem(item: unknown): boolean {
  const type = property(item, "type");
  return (
    typeof type === "string" &&
    [
      "CommandExecution",
      "DynamicToolCall",
      "McpToolCall",
      "CollabAgentToolCall",
    ].includes(type)
  );
}
function itemLinks(events: SessionEvidenceEvent[]): [string, string][] {
  const groups = new Map<string, Evidence[]>();
  for (const evidence of events.map(identities)) {
    for (const key of evidence.keys)
      groups.set(key, [...(groups.get(key) ?? []), evidence]);
  }
  return [...groups.values()].flatMap((group) => {
    if (!group.some((value) => isCompletionEvent(value.event))) return [];
    if (new Set(group.map((value) => value.phase)).size !== group.length)
      return [];
    return group
      .slice(1)
      .map((value): [string, string] => [group[0].event.id, value.event.id]);
  });
}

function turnLinks(events: SessionEvidenceEvent[]): [string, string][] {
  const completed = events.filter((event) =>
    [
      "task_complete",
      "task_completed",
      "turn_complete",
      "turn_completed",
    ].includes(detail(event).type ?? ""),
  );
  if (completed.length !== 1) return [];
  const end = completed[0];
  if (!end.turnId) return [];
  const message = property(detail(end).payload, "last_agent_message");
  const replies = events.filter(
    (event) =>
      event.turnId === end.turnId &&
      event.entry.kind === "assistant" &&
      typeof message === "string" &&
      message.length > 0 &&
      event.entry.text === message,
  );
  if (replies.length === 1) return [[replies[0].id, end.id]];
  const starts = events.filter(
    (event) =>
      event.turnId === end.turnId &&
      ["task_started", "turn_started"].includes(detail(event).type ?? ""),
  );
  return starts.length === 1 ? [[starts[0].id, end.id]] : [];
}

/** 仅合并同轮明确标识的生命周期；重复同阶段记录无法确定唯一活动时保留独立证据。 */
export function completionLinks(
  events: SessionEvidenceEvent[],
): [string, string][] {
  return [...itemLinks(events), ...turnLinks(events), ...activityLinks(events)];
}

function activityLinks(events: SessionEvidenceEvent[]): [string, string][] {
  const activities = events.filter((event) => event.entry.subagentActivity);
  const threads = new Set(
    activities.map((event) => event.entry.subagentActivity!.agentThreadId),
  );
  return [...threads].flatMap((thread) => {
    if (!thread) return [];
    const own = activities.filter(
      (event) => event.entry.subagentActivity!.agentThreadId === thread,
    );
    const starts = own.filter((event) =>
      ["started", "interacted"].includes(
        event.entry.subagentActivity!.kind ?? "",
      ),
    );
    const ends = own.filter((event) =>
      ["completed", "interrupted"].includes(
        event.entry.subagentActivity!.kind ?? "",
      ),
    );
    return starts.length === 1 &&
      ends.length === 1 &&
      starts[0].turnId === ends[0].turnId
      ? [[starts[0].id, ends[0].id] as [string, string]]
      : [];
  });
}
