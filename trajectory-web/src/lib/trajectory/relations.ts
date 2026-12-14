import { ordered } from "./order.ts";
import type { EvidenceEvent, TurnGroup } from "./types.ts";

function add<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
function tool(event: EvidenceEvent) {
  return event.kind === "tool" || event.kind === "file";
}
function itemCalls(events: EvidenceEvent[], warnings: string[]) {
  const index = new Map<string, string[]>();
  for (const event of events) {
    const { itemId, callId } = event.facts;
    if (tool(event) && itemId && callId) add(index, itemId, callId);
  }
  const aliases = new Map<string, string | undefined>();
  for (const [id, calls] of index) {
    if (new Set(calls).size === 1) aliases.set(id, calls[0]);
    else {
      aliases.set(id, undefined);
      warnings.push(`item_id ${id} 对应多个 call_id，未跨标识合并。`);
    }
  }
  return aliases;
}
function callKey(
  event: EvidenceEvent,
  aliases: Map<string, string | undefined>,
) {
  const { callId, itemId, itemType, type } = event.facts;
  if (callId) return callId;
  if (!itemId) return;
  if (aliases.has(itemId)) return aliases.get(itemId);
  // Codex 的执行投影用 call_id 作为条目 ID。返回消息自身的 ID 不具有这种含义。
  if (
    /^(command_?execution|fileChange|dynamicToolCall|mcpToolCall|collabAgentToolCall)$/i.test(
      itemType ?? type,
    )
  )
    return itemId;
}
function identity(
  event: EvidenceEvent,
  aliases: Map<string, string | undefined>,
) {
  const { kind, facts } = event;
  if (event.userProjectionKey) return [kind, event.userProjectionKey];
  if (kind === "hook") return facts.runId && ["hook", facts.runId];
  if (kind === "delegation") {
    const agent = facts.delegation!;
    return agent.id && [kind, agent.agentThreadId, agent.kind, agent.id];
  }
  if (tool(event)) {
    const call = callKey(event, aliases);
    if (call) return ["call", call];
  }
  if (["unknown", "context"].includes(kind)) return;
  return facts.itemId && [kind, facts.itemId];
}
function slot(event: EvidenceEvent) {
  const { phase, source, facts } = event;
  if (facts.type === "exec_command_output_delta") return event.id;
  const role = phase === "content" || facts.delegation ? facts.type : phase;
  return `${source}:${role}`;
}
function family(event: EvidenceEvent) {
  const { type, itemType, name } = event.facts;
  if (event.kind === "file" || name === "apply_patch") return "file";
  const token = (itemType ?? type).toLowerCase();
  if (token === "collabagenttoolcall" || isWaitRequest(event))
    return "collaboration";
  if (token.startsWith("mcp")) return "mcp";
  if (token.startsWith("dynamic")) return "dynamic";
  if (
    /^(command_?execution|exec_command)/.test(token) ||
    name === "exec_command"
  )
    return "command";
}
function isWaitRequest({ facts }: EvidenceEvent) {
  return facts.type === "function_call" && isWaitName(facts.name);
}
export function isWaitName(name?: string) {
  return /^(?:functions\.)?wait(?:_agents?)?$/.test(name ?? "");
}
function ambiguous(events: EvidenceEvent[], warnings: string[]) {
  if (events.length < 2) return false;
  const conflict =
    new Set(events.map(slot)).size !== events.length ||
    new Set(events.map(family).filter(Boolean)).size > 1;
  if (!conflict) return false;
  const { callId, itemId, runId } = events[0].facts;
  if (callId)
    warnings.push(`call_id ${callId} 对应多个调用或阶段冲突，保留独立记录。`);
  if (itemId) warnings.push(`item_id ${itemId} 不唯一，保留独立记录。`);
  if (runId) warnings.push(`Hook ${runId} 阶段重复，保留独立记录。`);
  return true;
}
function primaryEvent(events: EvidenceEvent[]) {
  return (
    events.find((event) => event.phase === "request") ??
    events.find((event) => event.phase === "begin") ??
    events[0]
  );
}
function sameRepresentation(event: EvidenceEvent, head: EvidenceEvent) {
  return (
    event.phase === head.phase ||
    (event.source !== head.source &&
      event.facts.itemId &&
      event.facts.itemId === head.facts.itemId &&
      event.phase === "snapshot")
  );
}
function relate(events: EvidenceEvent[], warnings: string[]) {
  const head = primaryEvent(events);
  const { callId } = head.facts;
  for (const event of events) {
    if (event === head) continue;
    const same = sameRepresentation(event, head);
    const label = callId ? `工具调用（call_id: ${callId}）` : "同一活动";
    event.relations.push({
      targetId: head.id,
      kind: same ? "representation" : "phase",
      label: same ? "同一活动的另一条记录" : label,
    });
  }
  if (callId && events.every((e) => e.phase === "return"))
    warnings.push(`call_id ${callId} 的调用尚未找到。`);
}
function causalLinks(groups: EvidenceEvent[][]) {
  const calls = new Map<string, EvidenceEvent[]>();
  for (const group of groups) {
    const call = group.find((event) => event.phase === "request");
    if (call?.facts.callId) add(calls, call.facts.callId, call);
  }
  for (const [event] of groups) {
    const id = event.facts.delegation?.id;
    if (!id) continue;
    const candidates = calls.get(id);
    if (candidates?.length === 1)
      event.relations.push({
        kind: "cause",
        targetId: candidates[0].id,
        label: `委派调用（call_id: ${id}）`,
      });
  }
}

function groupByIdentity(events: EvidenceEvent[], warnings: string[]) {
  const aliases = itemCalls(events, warnings);
  const buckets = new Map<string, EvidenceEvent[]>();
  for (const event of events) {
    const key = identity(event, aliases);
    add(buckets, key ? JSON.stringify(key) : event.id, event);
  }
  return buckets;
}
/** 分桶键是活动身份，关联边只描述证据关系，不对边求传递闭包。 */
export function activityGroups(group: TurnGroup, warnings: string[]) {
  const events = group.events.filter(
    (event) => !event.boundary || !group.isTurn,
  );
  if (!group.isTurn) return events.map((event) => [event]);
  const buckets = groupByIdentity(events, warnings);
  const result: EvidenceEvent[][] = [];
  for (const [key, bucket] of buckets) {
    if (ambiguous(bucket, warnings)) {
      for (const event of bucket) event.ambiguousIdentity = true;
      result.push(...bucket.map((event) => [event]));
    } else {
      for (const event of bucket) event.activityKey = key;
      relate(bucket, warnings);
      result.push(bucket);
    }
  }
  causalLinks(result);
  return ordered(events, result);
}
