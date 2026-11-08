import { property } from "./json-fields.ts";
import type { ConversationTypeOption } from "../types/session.ts";
import { JSONL_RECORD_TYPES } from "./conversation-types/catalog.ts";
export { JSONL_RECORD_TYPES } from "./conversation-types/catalog.ts";
const EVENT_FILTER_TYPES: Readonly<Record<string, string>> = Object.freeze({
  token_usage_record: "event/token-usage",
  token_count: "event/token-usage",
  reasoning: "event/reasoning",
  agent_reasoning: "event/reasoning",
  agent_reasoning_raw_content: "event/reasoning",
  agent_reasoning_section_break: "event/reasoning",
  task_started: "event/turn-start",
  turn_started: "event/turn-start",
  item_completed: "event/item-completed",
  turn_context: "event/turn-context",
  compacted: "event/compacted",
  retained_context: "event/retained-context",
  world_state: "event/world-state",
  thread_settings_applied: "event/thread-settings",
  additional_tools: "event/additional-tools",
  inter_agent_communication: "event/communication",
  security_risk_score: "event/security",
  realtime_item: "event/realtime",
});

export function filterLeaves(
  options: readonly ConversationTypeOption[],
): ConversationTypeOption[] {
  return options.flatMap((option) =>
    option.children ? filterLeaves(option.children) : [option],
  );
}

export function recordFilterType(
  value: unknown,
  options: readonly ConversationTypeOption[],
): string {
  for (const option of options) {
    if (option.value === value)
      return option.children ? (option.fallback ?? "other") : option.value;
    if (option.children) {
      const match = recordFilterType(value, option.children);
      if (match !== "other") return match;
    }
  }
  return "other";
}

function recordSubtype(record: unknown): unknown {
  const type = property(record, "type");
  const payload = property(record, "payload");
  if (type === "response_item") return property(payload, "type");
  if (type === "event_msg" && payload && typeof payload === "object")
    return property(payload, "type") ?? Object.keys(payload)[0];
  return type;
}
const TOOL_CALL_TYPES: Readonly<Record<string, string>> = {
  function_call: "tool-call/function",
  custom_tool_call: "tool-call/custom",
  exec_command_begin: "tool-call/command",
  mcp_tool_call_begin: "tool-call/mcp",
};
const TOOL_RESULT_TYPES: Readonly<Record<string, string>> = {
  function_call_output: "tool-result/function",
  custom_tool_call_output: "tool-result/custom",
  exec_command_end: "tool-result/command",
  mcp_tool_call_end: "tool-result/mcp",
};
function mappedSubtype(
  mapping: Readonly<Record<string, string>>,
  subtype: unknown,
): string | undefined {
  return typeof subtype === "string" && Object.hasOwn(mapping, subtype)
    ? mapping[subtype]
    : undefined;
}
function messageSubtype(
  kind: string,
  type: unknown,
  subtype: unknown,
): string | undefined {
  if (type === "response_item" && subtype === "message")
    return `${kind}/message`;
  if (
    type === "event_msg" &&
    (subtype === "user_message" || subtype === "agent_message")
  )
    return `${kind}/event`;
  return undefined;
}
function metadataSubtype(type: unknown): string | undefined {
  if (type === "session_meta") return "metadata/session-meta";
  if (type === "session_meta_entry") return "metadata/session-meta-entry";
  return undefined;
}
export function jsonlRecordFilterType(record: unknown, kind: unknown): string {
  const type = property(record, "type");
  const subtype = recordSubtype(record);
  let match: string | undefined;
  switch (kind) {
    case "event":
      return mappedSubtype(EVENT_FILTER_TYPES, subtype) ?? "event/other";
    case "user":
    case "assistant":
      match = messageSubtype(kind, type, subtype);
      break;
    case "tool-call":
      match = mappedSubtype(TOOL_CALL_TYPES, subtype);
      break;
    case "tool-result":
      match = mappedSubtype(TOOL_RESULT_TYPES, subtype);
      break;
    case "metadata":
      match = metadataSubtype(type);
      break;
  }
  return match ?? recordFilterType(kind, JSONL_RECORD_TYPES);
}
