import { AnalysisError, digest } from "./analysis-utils.js";
import { classifyJsonlLine } from "./analysis-classification.js";
import { isJsonRecord } from "./types.js";

interface ConversationTypeOption {
  value: string;
  label: string;
  children?: readonly ConversationTypeOption[];
  fallback?: string;
}
const property = (value: unknown, key: string): unknown =>
  isJsonRecord(value) ? value[key] : undefined;

const leaf = (value: string, label: string): ConversationTypeOption => ({
  value,
  label,
});
const group = (
  value: string,
  label: string,
  children: readonly ConversationTypeOption[],
  fallback?: string,
): ConversationTypeOption => ({ value, label, children, fallback });

export const JSONL_RECORD_TYPES = Object.freeze([
  group(
    "user",
    "用户消息",
    [
      leaf("user/message", "用户消息记录"),
      leaf("user/event", "用户消息事件"),
      leaf("user/other", "其他用户消息"),
    ],
    "user/other",
  ),
  group(
    "assistant",
    "助手消息",
    [
      leaf("assistant/message", "助手消息记录"),
      leaf("assistant/event", "助手消息事件"),
      leaf("assistant/other", "其他助手消息"),
    ],
    "assistant/other",
  ),
  group(
    "tool-call",
    "工具调用",
    [
      leaf("tool-call/function", "函数调用"),
      leaf("tool-call/custom", "自定义工具调用"),
      leaf("tool-call/command", "命令开始"),
      leaf("tool-call/mcp", "MCP 调用开始"),
      leaf("tool-call/other", "其他工具调用"),
    ],
    "tool-call/other",
  ),
  group(
    "tool-result",
    "工具结果",
    [
      leaf("tool-result/function", "函数结果"),
      leaf("tool-result/custom", "自定义工具结果"),
      leaf("tool-result/command", "命令结束"),
      leaf("tool-result/mcp", "MCP 调用结果"),
      leaf("tool-result/other", "其他工具结果"),
    ],
    "tool-result/other",
  ),
  group(
    "event",
    "事件",
    [
      leaf("event/token-usage", "Token 用量记录"),
      leaf("event/reasoning", "推理"),
      group("event/lifecycle", "回合与项目", [
        leaf("event/turn-start", "回合开始"),
        leaf("event/item-completed", "项目完成"),
      ]),
      group("event/context", "上下文", [
        leaf("event/turn-context", "运行上下文"),
        leaf("event/compacted", "上下文压缩"),
        leaf("event/retained-context", "保留上下文"),
        leaf("event/world-state", "世界状态"),
      ]),
      group("event/configuration", "配置", [
        leaf("event/thread-settings", "会话设置"),
        leaf("event/additional-tools", "附加工具"),
      ]),
      leaf("event/communication", "代理间通信"),
      leaf("event/security", "安全风险评分"),
      leaf("event/realtime", "实时项目"),
      leaf("event/other", "其他事件"),
    ],
    "event/other",
  ),
  group(
    "metadata",
    "会话元数据",
    [
      leaf("metadata/session-meta", "会话信息"),
      leaf("metadata/session-meta-entry", "会话信息条目"),
      leaf("metadata/other", "其他元数据"),
    ],
    "metadata/other",
  ),
  leaf("invalid", "解析告警"),
  leaf("empty", "空行"),
  leaf("oversized", "受限预览"),
  leaf("other", "其他类型"),
]);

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

const ITEM_LABELS: Readonly<Record<string, string>> = Object.freeze({
  userMessage: "用户消息",
  agentMessage: "助手回复",
  reasoning: "助手思考",
  commandExecution: "命令执行",
  fileChange: "文件变更",
  mcpToolCall: "MCP 工具调用",
  dynamicToolCall: "动态工具调用",
  functionCallOutput: "工具结果",
});

export const SQLITE_ITEM_TYPES: readonly ConversationTypeOption[] =
  Object.freeze([
    {
      value: "messages",
      label: "消息",
      children: ["userMessage", "agentMessage"].map((value) => ({
        value,
        label: ITEM_LABELS[value],
      })),
    },
    { value: "reasoning", label: ITEM_LABELS.reasoning },
    {
      value: "tools",
      label: "工具活动",
      children: [
        ...["commandExecution", "fileChange"].map((value) => ({
          value,
          label: ITEM_LABELS[value],
        })),
        {
          value: "calls",
          label: "工具调用",
          children: ["mcpToolCall", "dynamicToolCall"].map((value) => ({
            value,
            label: ITEM_LABELS[value],
          })),
        },
        { value: "functionCallOutput", label: ITEM_LABELS.functionCallOutput },
      ],
    },
    { value: "other", label: "其他类型" },
  ]);

export interface TypeFilters {
  metadata: { includeTypes: string[] | null; excludeTypes: string[] };
  effective: ReadonlySet<string>;
  signature: string;
}
function descendants(option: ConversationTypeOption): string[] {
  return option.children
    ? option.children.flatMap(descendants)
    : [option.value];
}
export const ALL_SQLITE_FILTER_SIGNATURE = digest(
  JSON.stringify(SQLITE_ITEM_TYPES.flatMap(descendants).sort()),
);
function filterMap(
  tree: readonly ConversationTypeOption[],
  result = new Map<string, string[]>(),
): Map<string, string[]> {
  for (const option of tree) {
    result.set(option.value, descendants(option));
    if (option.children) filterMap(option.children, result);
  }
  return result;
}
export function parseTypeFilters(
  url: URL,
  source: "jsonl" | "sqlite",
): TypeFilters | undefined {
  const include = url.searchParams.get("includeTypes"),
    exclude = url.searchParams.get("excludeTypes");
  if (include === null && exclude === null) return undefined;
  const tree = source === "jsonl" ? JSONL_RECORD_TYPES : SQLITE_ITEM_TYPES;
  const map = filterMap(tree);
  const parse = (raw: string | null): string[] | null => {
    if (raw === null) return null;
    let value: unknown;
    try {
      if (raw.length > 16_384) throw new Error();
      value = JSON.parse(raw);
    } catch {
      throw new AnalysisError(
        400,
        "invalid_input",
        "类型筛选必须为有效的 JSON 字符串数组。",
      );
    }
    if (
      !Array.isArray(value) ||
      value.length > 64 ||
      value.some((item) => typeof item !== "string" || !map.has(item))
    )
      throw new AnalysisError(
        400,
        "invalid_input",
        "类型筛选包含未知类型或超出数组上限。",
      );
    return [...new Set(value as string[])].sort();
  };
  const includeTypes = parse(include),
    excludeTypes = parse(exclude) ?? [];
  const effective = new Set(
    includeTypes === null
      ? tree.flatMap(descendants)
      : includeTypes.flatMap((key) => map.get(key) ?? []),
  );
  for (const key of excludeTypes)
    for (const leaf of map.get(key) ?? []) effective.delete(leaf);
  return {
    metadata: { includeTypes, excludeTypes },
    effective,
    signature: digest(JSON.stringify([...effective].sort())),
  };
}
export function sqliteFilterTypeSql(columns: readonly string[]): string {
  const known = SQLITE_ITEM_TYPES.flatMap(descendants).filter(
    (type) => type !== "other",
  );
  const classify = (expression: string) =>
    `CASE ${expression} ${known.map((type) => `WHEN '${type}' THEN '${type}'`).join(" ")} ELSE 'other' END`;
  const fallback = columns.includes("item_type")
    ? classify('"item_type"')
    : "'other'";
  if (!columns.includes("item_json")) return fallback;
  const lastType = `(SELECT type FROM json_each("item_json") WHERE key = 'type' ORDER BY id DESC LIMIT 1)`;
  const lastValue = `(SELECT value FROM json_each("item_json") WHERE key = 'type' ORDER BY id DESC LIMIT 1)`;
  return `CASE WHEN typeof("item_json") = 'text' THEN CASE WHEN json_valid("item_json") THEN CASE WHEN json_type("item_json") = 'object' AND ${lastType} = 'text' AND length(CAST(${lastValue} AS BLOB)) > 0 THEN ${classify(lastValue)} ELSE ${fallback} END ELSE ${fallback} END ELSE ${fallback} END`;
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

export function jsonlRecordFilterType(record: unknown, kind: unknown): string {
  const type = property(record, "type");
  const payload = property(record, "payload");
  const subtype =
    type === "response_item"
      ? property(payload, "type")
      : type === "event_msg" && payload && typeof payload === "object"
        ? (property(payload, "type") ?? Object.keys(payload)[0])
        : type;
  if (kind === "event")
    return typeof subtype === "string" &&
      Object.hasOwn(EVENT_FILTER_TYPES, subtype)
      ? EVENT_FILTER_TYPES[subtype]
      : "event/other";
  if (kind === "user" || kind === "assistant") {
    if (type === "response_item" && subtype === "message")
      return `${kind}/message`;
    if (
      type === "event_msg" &&
      (subtype === "user_message" || subtype === "agent_message")
    )
      return `${kind}/event`;
  }
  if (kind === "tool-call") {
    if (subtype === "function_call") return "tool-call/function";
    if (subtype === "custom_tool_call") return "tool-call/custom";
    if (subtype === "exec_command_begin") return "tool-call/command";
    if (subtype === "mcp_tool_call_begin") return "tool-call/mcp";
  }
  if (kind === "tool-result") {
    if (subtype === "function_call_output") return "tool-result/function";
    if (subtype === "custom_tool_call_output") return "tool-result/custom";
    if (subtype === "exec_command_end") return "tool-result/command";
    if (subtype === "mcp_tool_call_end") return "tool-result/mcp";
  }
  if (kind === "metadata") {
    if (type === "session_meta") return "metadata/session-meta";
    if (type === "session_meta_entry") return "metadata/session-meta-entry";
  }
  return recordFilterType(kind, JSONL_RECORD_TYPES);
}

export const jsonlFilterType = classifyJsonlLine;
