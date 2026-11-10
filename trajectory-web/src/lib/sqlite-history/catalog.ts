import type { ConversationTypeOption } from "../../types/session.ts";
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

export const TABLE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  threads: "会话信息",
  thread_turns: "会话轮次",
  thread_goals: "关联目标",
});

export const SUMMARY_FIELDS: Readonly<Record<string, string[]>> = Object.freeze(
  {
    threads: [
      "thread_id",
      "id",
      "title",
      "cwd",
      "model",
      "source",
      "created_at_ms",
      "updated_at_ms",
    ],
    thread_turns: [
      "turn_id",
      "thread_id",
      "status",
      "cwd",
      "started_at",
      "completed_at",
      "started_at_ms",
      "completed_at_ms",
      "duration_ms",
    ],
    thread_goals: [
      "goal_id",
      "id",
      "thread_id",
      "title",
      "status",
      "created_at_ms",
      "updated_at_ms",
    ],
  },
);

export const TIMESTAMP_FIELDS = new Set([
  "created_at_ms",
  "updated_at_ms",
  "started_at_ms",
  "completed_at_ms",
]);
