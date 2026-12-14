import { textFrom } from "@codex-trajectory/rollout-preview/source";
import { mcpToolResultParts, toolOutputParts } from "../markdown-content.ts";
import { isRecord, property } from "../json-fields.ts";
import {
  readableFields,
  reasoningSummary,
  responseItemSummary,
} from "./summaries.ts";
import type { RecordView } from "./model.ts";

const recordTitles: Record<string, string> = {
  task_started: "回合开始",
  additional_tools: "附加工具",
  world_state: "世界状态",
  thread_settings_applied: "会话设置已应用",
  item_completed: "项目完成",
  reasoning: "推理事件",
  token_usage_record: "Token 用量记录",
  turn_context: "运行上下文",
  compacted: "上下文压缩",
  inter_agent_communication: "代理间通信",
  retained_context: "保留上下文",
  security_risk_score: "安全风险评分",
  realtime_item: "实时项目",
};

const eventTitles: Record<string, string> = {
  task_started: "回合开始",
  turn_started: "回合开始",
  thread_settings_applied: "会话设置已应用",
  item_completed: "项目完成",
  reasoning: "推理事件",
};

function primitiveView(record: unknown): RecordView {
  if (record === null)
    return { kind: "event", title: "JSON null", text: "null" };
  if (Array.isArray(record))
    return { kind: "event", title: "JSON 数组", text: readableFields(record) };
  return { kind: "event", title: "JSON 原始值", text: String(record) };
}

function messageView(role: unknown, content: unknown): RecordView {
  if (role === "user")
    return {
      kind: "user",
      title: "用户消息",
      text: textFrom(content),
      markdown: true,
    };
  return {
    kind: "assistant",
    title: "助手消息",
    text: textFrom(content),
    markdown: true,
  };
}

function responseToolCall(item: unknown, type: unknown): RecordView {
  const args = property(item, "arguments") ?? property(item, "input") ?? "";
  return {
    kind: "tool-call",
    title: property(item, "name") ?? type,
    text:
      isRecord(args) && typeof property(item, "call_id") === "string"
        ? JSON.stringify(args)
        : args,
  };
}
function responseToolResult(item: unknown): RecordView {
  return {
    kind: "tool-result",
    title: `${property(item, "name") ?? "工具"} · 结果`,
    contentParts: toolOutputParts(
      property(item, "output") ?? property(item, "content") ?? "",
    ),
  };
}
function responseItemView(item: unknown): RecordView {
  const type = property(item, "type");
  switch (type) {
    case "message":
      return messageView(property(item, "role"), property(item, "content"));
    case "function_call":
    case "custom_tool_call":
      return responseToolCall(item, type);
    case "function_call_output":
    case "custom_tool_call_output":
      return responseToolResult(item);
    case "additional_tools":
      return { kind: "event", title: "附加工具", text: readableFields(item) };
    case "reasoning":
      return {
        kind: "event",
        title: "推理内容",
        text: reasoningSummary(isRecord(item) ? item : {}),
      };
    default:
      return {
        kind: "event",
        title: type ?? "response_item",
        text: readableFields(item),
      };
  }
}

function completedItem(detail: unknown): RecordView {
  const fields = isRecord(detail)
    ? Object.fromEntries(
        Object.entries(detail).filter(([key]) => key !== "item"),
      )
    : {};
  const summary = responseItemSummary(property(detail, "item"))
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return {
    kind: "event",
    title: eventTitles.item_completed,
    text: `${readableFields(fields)}\n已完成项目:\n${summary}`,
  };
}

function eventToolCall(detail: unknown, event: unknown): RecordView {
  const command = property(detail, "command");
  const argv =
    Array.isArray(command) &&
    command.every((value) => typeof value === "string") &&
    typeof property(detail, "call_id") === "string";
  return {
    kind: "tool-call",
    title: argv
      ? command.join(" ")
      : (command ?? property(detail, "tool") ?? event),
    text: readableFields(detail),
  };
}
function mcpResultView(detail: unknown, event: unknown): RecordView {
  return {
    kind: "tool-result",
    title: `${property(detail, "tool") ?? property(property(detail, "invocation"), "name") ?? event} · 结果`,
    contentParts: mcpToolResultParts(property(detail, "result")),
  };
}
function eventMessage(role: string, detail: unknown): RecordView {
  return messageView(
    role,
    property(detail, "message") ?? property(detail, "content"),
  );
}
function eventView(event: unknown, detail: unknown): RecordView | null {
  switch (event) {
    case "user_message":
      return eventMessage("user", detail);
    case "agent_message":
      return eventMessage("assistant", detail);
    case "exec_command_begin":
    case "mcp_tool_call_begin":
      return eventToolCall(detail, event);
    case "mcp_tool_call_end":
      return mcpResultView(detail, event);
    case "exec_command_end":
      return {
        kind: "tool-result",
        title: `${property(detail, "command") ?? event} · 结果`,
        text: readableFields(detail),
      };
    case "item_completed":
      return property(detail, "item") ? completedItem(detail) : null;
    default:
      return null;
  }
}

function eventMessageView(payload: unknown, type: unknown): RecordView {
  const event =
    payload && typeof payload === "object"
      ? (property(payload, "type") ?? Object.keys(payload)[0])
      : "";
  const detail = property(payload, "type")
    ? payload
    : (property(payload, event) ?? {});
  const view = eventView(event, detail);
  if (view) return view;
  const title =
    typeof event === "string" && Object.hasOwn(eventTitles, event)
      ? eventTitles[event]
      : event || type;
  return { kind: "event", title, text: readableFields(payload) };
}

function sessionMetadataView(payload: unknown): RecordView {
  const initialMessage = textFrom(property(payload, "initial_user_message"));
  const instructions = property(property(payload, "base_instructions"), "text");
  const text = [
    initialMessage,
    typeof instructions === "string" && instructions.length > 0
      ? `基础指令（base_instructions）\n${instructions}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { kind: "metadata", title: "会话元数据", text };
}

export function classify(record: unknown): RecordView {
  if (!isRecord(record)) return primitiveView(record);
  const type = record.type ?? "unknown";
  const payload = record.payload ?? {};
  switch (type) {
    case "session_meta":
    case "session_meta_entry":
      return sessionMetadataView(payload);
    case "response_item":
      return responseItemView(payload);
    case "event_msg":
      return eventMessageView(payload, type);
    default:
      return {
        kind: "event",
        title:
          typeof type === "string" && Object.hasOwn(recordTitles, type)
            ? recordTitles[type]
            : type,
        text: readableFields(payload),
      };
  }
}
