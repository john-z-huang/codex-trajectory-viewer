import { TOOLS } from "./contracts.js";

const TOOL_CODES = new Set([
  "invalid_input",
  "invalid_cursor",
  "stale_revision",
  "not_found",
  "ambiguous_session",
  "source_unavailable",
  "server_unavailable",
  "timeout",
  "cancelled",
  "budget_too_small",
  "invalid_server_response",
  "zero_progress",
  "internal_error",
  "server_read_error",
  "server_timeout",
  "request_cancelled",
  "server_busy",
  "busy",
  "request_too_large",
  "query_too_large",
  "redirect_rejected",
  "invalid_server_url",
  "server_error",
]);

const CALL_STAGES = new Set([
  "tool_call",
  "initial_page",
  "search",
  "direct_read",
  "value",
  "overview",
]);

export function safeCallContext(tool, args = {}, stage = "tool_call") {
  const input = args ?? {};
  const count = (value) => (typeof value === "string" ? value.length : 0);
  const include = Array.isArray(input.includeTypes)
    ? input.includeTypes.length
    : 0;
  const exclude = Array.isArray(input.excludeTypes)
    ? input.excludeTypes.length
    : 0;
  return {
    tool: TOOLS.includes(tool) ? tool : "unknown_tool",
    stage: CALL_STAGES.has(stage) ? stage : "tool_call",
    qUtf16Length: count(input.q),
    columnNameLength: count(input.column),
    rowRefLength: count(input.rowRef),
    filterCount: include + exclude,
  };
}

function errorTexts(value) {
  const texts = [];
  if (typeof value?.message === "string") texts.push(value.message);
  const content = Array.isArray(value?.content)
    ? value.content.slice(0, 8)
    : [];
  for (const item of content)
    if (item?.type === "text" && typeof item.text === "string")
      texts.push(item.text);
  return texts;
}

function classifyErrorText(text) {
  try {
    const code = JSON.parse(text)?.error?.code;
    if (TOOL_CODES.has(code)) return code;
  } catch {
    // SDK 校验错误可能是纯文本；仅继续匹配固定前缀，绝不返回正文。
  }
  const prefix = text.slice(0, 1024).replace(/^MCP error -?\d+: /, "");
  if (
    ["Input validation error:", "Invalid arguments for tool "].some((part) =>
      prefix.startsWith(part),
    )
  )
    return "mcp_input_validation";
  const outputPrefixes = [
    "Output validation error:",
    "Structured content does not match the tool's output schema:",
    "Failed to validate structured content:",
  ];
  if (
    outputPrefixes.some((part) => prefix.startsWith(part)) ||
    /^Tool [^\r\n]+ has an output schema but did not return structured content/.test(
      prefix,
    )
  )
    return "mcp_output_validation";
  return null;
}

export function classifyMcpFailure(value) {
  for (const text of errorTexts(value)) {
    const code = classifyErrorText(text);
    if (code) return code;
  }
  const rpcCode = value?.code;
  if (TOOL_CODES.has(rpcCode)) return rpcCode;
  if (Number.isInteger(rpcCode) && rpcCode >= -32768 && rpcCode <= -32000)
    return "rpc_error";
  return value?.isError ? "tool_error" : "sdk_request_failed";
}

export class LocalFailure extends Error {
  constructor(code, context) {
    super(code);
    this.code = code;
    this.context = context;
  }
}

export class LocalSkip extends LocalFailure {}

export function expectBudgetFailure(value) {
  const code = classifyMcpFailure(value);
  if (code !== "budget_too_small") throw new LocalFailure(code);
}

export const expect = (condition, code) => {
  if (!condition) throw new LocalFailure(code);
};
