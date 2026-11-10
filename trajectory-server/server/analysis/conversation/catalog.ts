/**
 * 定义 JSONL 与 SQLite 对话类型的父组和叶节点。
 */
export interface ConversationTypeOption {
  value: string;
  label: string;
  children?: readonly ConversationTypeOption[];
  fallback?: string;
}
/**
 * 构造类型树的叶节点，保留公开筛选 key 与显示标签。
 */
export const leaf = (value: string, label: string): ConversationTypeOption => ({
  value,
  label,
});
export const JSONL_RECORD_TYPES = Object.freeze([
  {
    value: "user",
    label: "用户消息",
    children: [
      leaf("user/message", "用户消息记录"),
      leaf("user/event", "用户消息事件"),
      leaf("user/other", "其他用户消息"),
    ],
    fallback: "user/other",
  },
  {
    value: "assistant",
    label: "助手消息",
    children: [
      leaf("assistant/message", "助手消息记录"),
      leaf("assistant/event", "助手消息事件"),
      leaf("assistant/other", "其他助手消息"),
    ],
    fallback: "assistant/other",
  },
  {
    value: "tool-call",
    label: "工具调用",
    children: [
      leaf("tool-call/function", "函数调用"),
      leaf("tool-call/custom", "自定义工具调用"),
      leaf("tool-call/command", "命令开始"),
      leaf("tool-call/mcp", "MCP 调用开始"),
      leaf("tool-call/other", "其他工具调用"),
    ],
    fallback: "tool-call/other",
  },
  {
    value: "tool-result",
    label: "工具结果",
    children: [
      leaf("tool-result/function", "函数结果"),
      leaf("tool-result/custom", "自定义工具结果"),
      leaf("tool-result/command", "命令结束"),
      leaf("tool-result/mcp", "MCP 调用结果"),
      leaf("tool-result/other", "其他工具结果"),
    ],
    fallback: "tool-result/other",
  },
  {
    value: "event",
    label: "事件",
    children: [
      leaf("event/token-usage", "Token 用量记录"),
      leaf("event/reasoning", "推理"),
      {
        value: "event/lifecycle",
        label: "回合与项目",
        children: [
          leaf("event/turn-start", "回合开始"),
          leaf("event/item-completed", "项目完成"),
        ],
      },
      {
        value: "event/context",
        label: "上下文",
        children: [
          leaf("event/turn-context", "运行上下文"),
          leaf("event/compacted", "上下文压缩"),
          leaf("event/retained-context", "保留上下文"),
          leaf("event/world-state", "世界状态"),
        ],
      },
      {
        value: "event/configuration",
        label: "配置",
        children: [
          leaf("event/thread-settings", "会话设置"),
          leaf("event/additional-tools", "附加工具"),
        ],
      },
      leaf("event/communication", "代理间通信"),
      leaf("event/security", "安全风险评分"),
      leaf("event/realtime", "实时项目"),
      leaf("event/other", "其他事件"),
    ],
    fallback: "event/other",
  },
  {
    value: "metadata",
    label: "会话元数据",
    children: [
      leaf("metadata/session-meta", "会话信息"),
      leaf("metadata/session-meta-entry", "会话信息条目"),
      leaf("metadata/other", "其他元数据"),
    ],
    fallback: "metadata/other",
  },
  leaf("invalid", "解析告警"),
  leaf("empty", "空行"),
  leaf("oversized", "受限预览"),
  leaf("other", "其他类型"),
]);
export const EVENT_FILTER_TYPES: Readonly<Record<string, string>> =
  Object.freeze({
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
export const ITEM_LABELS: Readonly<Record<string, string>> = Object.freeze({
  userMessage: "用户消息",
  agentMessage: "助手回复",
  reasoning: "助手思考",
  commandExecution: "命令执行",
  fileChange: "文件变更",
  mcpToolCall: "MCP 工具调用",
  dynamicToolCall: "动态工具调用",
  functionCallOutput: "工具结果",
  subAgentActivity: "子代理活动",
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
    { value: "subAgentActivity", label: ITEM_LABELS.subAgentActivity },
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
