import type { ConversationTypeOption } from "../../types/session.ts";
const leaf = (value: string, label: string): ConversationTypeOption => ({
  value,
  label,
});
const group = (
  value: string,
  label: string,
  options: { children: readonly ConversationTypeOption[]; fallback?: string },
): ConversationTypeOption => ({ value, label, ...options });

export const JSONL_RECORD_TYPES = Object.freeze([
  group("user", "用户消息", {
    children: [
      leaf("user/message", "用户消息记录"),
      leaf("user/event", "用户消息事件"),
      leaf("user/other", "其他用户消息"),
    ],
    fallback: "user/other",
  }),
  group("assistant", "助手消息", {
    children: [
      leaf("assistant/message", "助手消息记录"),
      leaf("assistant/event", "助手消息事件"),
      leaf("assistant/other", "其他助手消息"),
    ],
    fallback: "assistant/other",
  }),
  group("tool-call", "工具调用", {
    children: [
      leaf("tool-call/function", "函数调用"),
      leaf("tool-call/custom", "自定义工具调用"),
      leaf("tool-call/command", "命令开始"),
      leaf("tool-call/mcp", "MCP 调用开始"),
      leaf("tool-call/other", "其他工具调用"),
    ],
    fallback: "tool-call/other",
  }),
  group("tool-result", "工具结果", {
    children: [
      leaf("tool-result/function", "函数结果"),
      leaf("tool-result/custom", "自定义工具结果"),
      leaf("tool-result/command", "命令结束"),
      leaf("tool-result/mcp", "MCP 调用结果"),
      leaf("tool-result/other", "其他工具结果"),
    ],
    fallback: "tool-result/other",
  }),
  group("event", "事件", {
    children: [
      leaf("event/token-usage", "Token 用量记录"),
      leaf("event/reasoning", "推理"),
      group("event/lifecycle", "回合与项目", {
        children: [
          leaf("event/turn-start", "回合开始"),
          leaf("event/item-completed", "项目完成"),
        ],
      }),
      group("event/context", "上下文", {
        children: [
          leaf("event/turn-context", "运行上下文"),
          leaf("event/compacted", "上下文压缩"),
          leaf("event/retained-context", "保留上下文"),
          leaf("event/world-state", "世界状态"),
        ],
      }),
      group("event/configuration", "配置", {
        children: [
          leaf("event/thread-settings", "会话设置"),
          leaf("event/additional-tools", "附加工具"),
        ],
      }),
      leaf("event/communication", "代理间通信"),
      leaf("event/security", "安全风险评分"),
      leaf("event/realtime", "实时项目"),
      leaf("event/other", "其他事件"),
    ],
    fallback: "event/other",
  }),
  group("metadata", "会话元数据", {
    children: [
      leaf("metadata/session-meta", "会话信息"),
      leaf("metadata/session-meta-entry", "会话信息条目"),
      leaf("metadata/other", "其他元数据"),
    ],
    fallback: "metadata/other",
  }),
  leaf("invalid", "解析告警"),
  leaf("empty", "空行"),
  leaf("oversized", "受限预览"),
  leaf("other", "其他类型"),
]);
