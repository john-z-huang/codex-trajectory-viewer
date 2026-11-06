/**
 * 按记录类型选择消息、事件和工具内容的展示投影。
 */
import { textFrom } from "@codex-trajectory/rollout-preview";
import { isRecord, property, type RecordView } from "./model.js";
import {
  stringify,
  toolOutputParts,
  mcpToolResultParts,
} from "./content-parts.js";
import {
  readableFields,
  reasoningSummary,
  responseItemSummary,
  recordTitles,
  eventTitles,
} from "./record-summary.js";

/**
 * 为合法 JSON 原始值保留可读事件视图。
 */
function primitiveView(record: unknown): RecordView {
  return { kind: "event", title: "原始记录", text: stringify(record) };
}

/**
 * 将响应消息角色与正文映射到消息视图。
 */
function messageView(role: "user" | "assistant", content: unknown): RecordView {
  return {
    kind: role,
    title: role === "user" ? "用户消息" : "助手消息",
    text: textFrom(content),
    markdown: true,
  };
}

/**
 * 选择响应项目的可读标题。
 */
function responseTitle(item: Record<string, unknown>): unknown {
  if (item.type === "additional_tools") return "附加工具";
  if (item.type === "reasoning") return "推理内容";
  return item.type ?? "response_item";
}

/**
 * 保留工具调用名称与参数的纯文本视图。
 */
function responseCallView(item: Record<string, unknown>): RecordView {
  return {
    kind: "tool-call",
    title: item.name ?? item.type,
    text: item.arguments ?? item.input ?? "",
  };
}
/**
 * 生成工具结果的内容项视图。
 */
function responseResultView(item: Record<string, unknown>): RecordView {
  return {
    kind: "tool-result",
    title: `${item.name ?? "工具"} · 结果`,
    contentParts: toolOutputParts(item.output ?? item.content ?? ""),
  };
}

/**
 * 按响应项目子类型选择消息、工具或事件视图。
 */
function responseView(item: Record<string, unknown>): RecordView {
  if (item.type === "message")
    return messageView(
      item.role === "user" ? "user" : "assistant",
      item.content,
    );
  if (item.type === "function_call" || item.type === "custom_tool_call")
    return responseCallView(item);
  if (
    item.type === "function_call_output" ||
    item.type === "custom_tool_call_output"
  )
    return responseResultView(item);
  return {
    kind: "event",
    title: responseTitle(item),
    text:
      item.type === "reasoning" ? reasoningSummary(item) : readableFields(item),
  };
}

/**
 * 保留项目完成事件及其内嵌项目摘要。
 */
function completedItemView(detail: Record<string, unknown>): RecordView {
  const fields = Object.fromEntries(
    Object.entries(detail).filter(([key]) => key !== "item"),
  );
  const item = responseItemSummary(detail.item)
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return {
    kind: "event",
    title: eventTitles.item_completed,
    text: `${readableFields(fields)}\n已完成项目:\n${item}`,
  };
}

/**
 * 读取用户或助手消息事件的正文。
 */
function eventMessageView(
  event: unknown,
  detail: Record<string, unknown>,
): RecordView | undefined {
  if (event === "user_message")
    return messageView("user", detail.message ?? detail.content);
  if (event === "agent_message")
    return messageView("assistant", detail.message ?? detail.content);
  return undefined;
}
/**
 * 生成命令或 MCP 调用开始事件的纯文本视图。
 */
function eventCallView(
  event: unknown,
  detail: Record<string, unknown>,
): RecordView {
  return {
    kind: "tool-call",
    title: detail.command ?? detail.tool ?? event,
    text: readableFields(detail),
  };
}
/**
 * 提取 MCP 调用结束事件中的结果内容。
 */
function mcpResultView(
  event: unknown,
  detail: Record<string, unknown>,
): RecordView {
  return {
    kind: "tool-result",
    title: `${detail.tool ?? property(detail.invocation, "name") ?? event} · 结果`,
    contentParts: mcpToolResultParts(detail.result),
  };
}

/**
 * 区分消息与工具活动事件的展示分支。
 */
function eventActionView(
  event: unknown,
  detail: Record<string, unknown>,
): RecordView | undefined {
  const message = eventMessageView(event, detail);
  if (message) return message;
  if (event === "exec_command_begin" || event === "mcp_tool_call_begin")
    return eventCallView(event, detail);
  if (event === "mcp_tool_call_end") return mcpResultView(event, detail);
  if (event === "exec_command_end")
    return {
      kind: "tool-result",
      title: `${detail.command ?? event} · 结果`,
      text: readableFields(detail),
    };
  if (event === "item_completed" && detail.item)
    return completedItemView(detail);
  return undefined;
}

/**
 * 兼容 keyed 和 discriminator 两种事件载荷。
 */
function eventPayload(payload: Record<string, unknown>) {
  // Web 的 keyed event 使用首个键，不能采用关联 ID 提取所用的跳过元数据规则。
  const event =
    payload && typeof payload === "object"
      ? (payload.type ?? Object.keys(payload)[0])
      : "";
  const detail = (
    payload?.type ? payload : (property(payload, event) ?? {})
  ) as Record<string, unknown>;
  return { event, detail };
}

/**
 * 生成已知事件标题及未知事件的可读兜底。
 */
function eventView(
  payload: Record<string, unknown>,
  type: unknown,
): RecordView {
  const { event, detail } = eventPayload(payload);
  const action = eventActionView(event, detail);
  if (action) return action;
  const title =
    typeof event === "string" && Object.hasOwn(eventTitles, event)
      ? eventTitles[event]
      : event || type;
  return { kind: "event", title, text: readableFields(payload) };
}

/**
 * 按照记录结构选择相应分类分支。
 */
export function classify(record: unknown): RecordView {
  if (!isRecord(record)) return primitiveView(record);
  const type = record.type ?? "unknown";
  const payload = (record.payload ?? {}) as Record<string, unknown>;
  if (type === "session_meta" || type === "session_meta_entry") {
    return {
      kind: "metadata",
      title: "会话元数据",
      text: textFrom(payload.initial_user_message),
    };
  }
  if (type === "response_item") return responseView(payload);
  if (type === "event_msg") return eventView(payload, type);
  const title =
    typeof type === "string" && Object.hasOwn(recordTitles, type)
      ? recordTitles[type]
      : type;
  return { kind: "event", title, text: readableFields(payload) };
}
