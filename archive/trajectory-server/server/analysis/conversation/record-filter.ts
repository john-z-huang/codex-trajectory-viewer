/**
 * 将 rollout 记录归一到可筛选的对话类型。
 */
import { isJsonRecord } from "../../types.js";
import {
  JSONL_RECORD_TYPES,
  EVENT_FILTER_TYPES,
  type ConversationTypeOption,
} from "./catalog.js";

/**
 * 仅从对象值读取字段，避免直接访问不可信输入。
 */
export const property = (value: unknown, key: string): unknown =>
  isJsonRecord(value) ? value[key] : undefined;

/**
 * 将已知分类归一到叶节点，未知值落入兜底类型。
 */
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
/**
 * 兼容 discriminator 与 keyed 事件的子类型。
 */
function recordSubtype(record: unknown): unknown {
  const type = property(record, "type"),
    payload = property(record, "payload");
  if (type === "response_item") return property(payload, "type");
  if (type === "event_msg" && payload && typeof payload === "object")
    return property(payload, "type") ?? Object.keys(payload)[0];
  return type;
}
/**
 * 查找记录子类型对应的固定筛选 key。
 */
function mappedType(
  map: Readonly<Record<string, string>>,
  value: unknown,
): string | undefined {
  if (typeof value !== "string" || !Object.hasOwn(map, value)) return undefined;
  return map[value];
}
/**
 * 区分用户和助手的消息记录与消息事件。
 */
function messageType(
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
/**
 * 匹配工具、元数据等细分记录类型。
 */
function specificType(record: unknown, kind: unknown): string | undefined {
  const type = property(record, "type"),
    subtype = recordSubtype(record);
  if (kind === "event")
    return mappedType(EVENT_FILTER_TYPES, subtype) ?? "event/other";
  if (kind === "user" || kind === "assistant")
    return messageType(kind, type, subtype);
  if (kind === "tool-call") return mappedType(TOOL_CALL_TYPES, subtype);
  if (kind === "tool-result") return mappedType(TOOL_RESULT_TYPES, subtype);
  if (kind !== "metadata") return undefined;
  if (type === "session_meta") return "metadata/session-meta";
  if (type === "session_meta_entry") return "metadata/session-meta-entry";
  return undefined;
}
/**
 * 结合展示类型和原始事件选择公开筛选叶节点。
 */
export function jsonlRecordFilterType(record: unknown, kind: unknown): string {
  return (
    specificType(record, kind) ?? recordFilterType(kind, JSONL_RECORD_TYPES)
  );
}
