/**
 * 生成消息、推理和工具项目的可读文本摘要。
 */
import { property } from "./model.js";
export const fieldLabels: Record<string, string> = {
  type: "类型",
  role: "角色",
  name: "名称",
  description: "说明",
  tools: "工具列表",
  model: "模型",
  approval_policy: "审批策略",
  thread_id: "线程 ID",
  turn_id: "回合 ID",
  session_id: "会话 ID",
  root_turn_id: "根回合 ID",
  response_id: "响应 ID",
  started_at: "开始时间",
  started_at_ms: "开始时间（毫秒）",
  completed_at_ms: "完成时间（毫秒）",
  trace_id: "追踪 ID",
  model_context_window: "模型上下文窗口",
  collaboration_mode_kind: "协作模式",
  full: "完整状态",
  state: "状态",
  thread_settings: "线程设置",
  summary: "摘要",
  content: "内容",
  encrypted_content: "加密内容",
  input_tokens: "输入 token 数",
  output_tokens: "输出 token 数",
  total_tokens: "总 token 数",
  cached_input_tokens: "缓存输入 token 数",
  reasoning_output_tokens: "推理输出 token 数",
  usage: "用量",
  turn_token_usage: "本回合用量",
  thread_token_usage: "线程用量",
  arguments: "参数",
  input: "输入",
  output: "输出",
  item: "已完成项目",
  message: "消息",
  cwd: "工作目录",
  branch: "分支",
};
/**
 * 优先使用已知字段标签，未知字段保留原名。
 */
export const fieldLabel = (key: string): string =>
  fieldLabels[key] ?? key.replaceAll("_", " ");
/**
 * 递归生成字段说明而不执行记录中的内容。
 */
export function readableFields(value: unknown, depth = 0): string {
  const indent = "  ".repeat(depth);
  if (Array.isArray(value)) {
    if (!value.length) return `${indent}(空列表)`;
    return value
      .map((item) => {
        if (item && typeof item === "object")
          return `${indent}-\n${readableFields(item, depth + 1)}`;
        return `${indent}- ${item === null ? "null" : String(item)}`;
      })
      .join("\n");
  }
  if (!value || typeof value !== "object")
    return `${indent}${value === null ? "null" : String(value ?? "")}`;
  const lines = Object.entries(value).map(([key, item]) => {
    const label = `${indent}${fieldLabel(key)}`;
    if (Array.isArray(item))
      return `${label}:\n${readableFields(item, depth + 1)}`;
    if (item && typeof item === "object")
      return `${label}:\n${readableFields(item, depth + 1)}`;
    return `${label}: ${item === null ? "null" : String(item)}`;
  });
  return lines.length ? lines.join("\n") : `${indent}(无字段)`;
}
/**
 * 整理单个推理片段及其补充字段。
 */
function reasoningSegment(segment: unknown): string[] {
  if (typeof segment === "string") return [`  - ${segment}`];
  if (
    !segment ||
    typeof segment !== "object" ||
    typeof property(segment, "text") !== "string"
  )
    return [readableFields(segment, 1)];
  const type = property(segment, "type");
  const lines = [
    `  - ${property(segment, "text")}${type ? `（${fieldLabel("type")}: ${type}）` : ""}`,
  ];
  const extra = Object.fromEntries(
    Object.entries(segment).filter(([key]) => key !== "text" && key !== "type"),
  );
  if (Object.keys(extra).length) lines.push(readableFields(extra, 2));
  return lines;
}
/**
 * 保留推理摘要与可识别正文的顺序。
 */
export function reasoningSummary(item: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const field of ["summary", "content"]) {
    const value = item[field];
    if (value === undefined) continue;
    const segments: unknown[] = Array.isArray(value) ? value : [value];
    lines.push(`${fieldLabel(field)}:`);
    for (const segment of segments) lines.push(...reasoningSegment(segment));
  }
  if (item.encrypted_content !== undefined) {
    lines.push(
      `加密内容: ${item.encrypted_content ? "存在加密内容（内容不在摘要中展开）" : "无"}`,
    );
  }
  const extra = Object.fromEntries(
    Object.entries(item).filter(
      ([key]) =>
        !["type", "summary", "content", "encrypted_content"].includes(key),
    ),
  );
  if (Object.keys(extra).length) lines.push(readableFields(extra));
  return lines.join("\n") || "(无可显示的推理文本)";
}
/**
 * 整理响应内容项并保留未知字段说明。
 */
export function responseContentSummary(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return readableFields(content);
  if (!content.length) return "(空列表)";
  return content
    .map((part: unknown) => {
      if (typeof part === "string") return `  - ${part}`;
      if (
        part &&
        typeof part === "object" &&
        typeof property(part, "text") === "string"
      ) {
        const suffix = property(part, "type")
          ? `（${fieldLabel("type")}: ${property(part, "type")}）`
          : "";
        const extra = Object.fromEntries(
          Object.entries(part).filter(
            ([key]) => key !== "text" && key !== "type",
          ),
        );
        return [
          `  - ${property(part, "text")}${suffix}`,
          Object.keys(extra).length ? readableFields(extra, 2) : "",
        ]
          .filter(Boolean)
          .join("\n");
      }
      return `  -\n${readableFields(part, 2)}`;
    })
    .join("\n");
}
/**
 * 按消息或推理结构生成可读项目摘要。
 */
export function responseItemSummary(value: unknown): string {
  const item = value as Record<string, unknown> | null | undefined;
  if (!item || typeof item !== "object") return readableFields(item);
  if (item.type === "reasoning")
    return `类型: 推理内容\n${reasoningSummary(item)}`;
  if (item.type === "message") {
    const content = responseContentSummary(item.content);
    const extra = Object.fromEntries(
      Object.entries(item).filter(
        ([key]) => !["type", "role", "content"].includes(key),
      ),
    );
    return [
      "类型: 消息",
      `角色: ${item.role ?? "未知"}`,
      `内容:\n${content || "  (无文本内容)"}`,
      Object.keys(extra).length ? readableFields(extra) : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return readableFields(item);
}
export const recordTitles: Record<string, string> = {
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
export const eventTitles: Record<string, string> = {
  task_started: "回合开始",
  turn_started: "回合开始",
  thread_settings_applied: "会话设置已应用",
  item_completed: "项目完成",
  reasoning: "推理事件",
};
