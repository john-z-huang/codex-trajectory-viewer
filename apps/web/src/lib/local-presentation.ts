import { catalogSummary, catalogCounts } from "./injected-catalog.ts";
import type { Activity } from "../types/api.ts";
import { isRecord, property } from "./json-fields.ts";

export type Fields = Record<string, unknown>;
export const stringValue = (v: unknown) => (typeof v === "string" ? v : "");
export function payload(item: Activity) {
  const data = property(item.raw, "payload");
  return isRecord(data) ? data : {};
}
const events = new Map(
  Object.entries({
    world_state: "世界状态",
    thread_settings_applied: "线程设置",
    task_started: "轮次开始",
    task_complete: "轮次完成",
    turn_aborted: "轮次中断",
    token_usage_record: "请求用量",
    token_count: "上下文用量",
    turn_context: "运行上下文",
    session_meta: "会话初始状态",
    compacted: "上下文压缩",
    user_message: "用户消息",
    agent_message: "助手消息",
    exec_command_begin: "命令开始",
    exec_command_end: "命令结束",
    error: "错误",
    warning: "警告",
  }),
);
const roles = new Map(
  Object.entries({
    developer: "开发者指令",
    system: "系统指令",
    user: "用户消息",
    assistant: "助手消息",
    tool: "工具消息",
  }),
);
// 仅匹配 exec 输入开头的直接目录检索，不执行或推断任意脚本。
export function isCatalogSearch(item: Activity) {
  const p = payload(item);
  return (
    item.event === "custom_tool_call" &&
    p.name === "exec" &&
    /^\s*(?:(?:const|let|var)\s+[\w$]+\s*=\s*|text\s*\(\s*)?ALL_TOOLS\s*\.\s*(?:filter|find|some)\s*\(/.test(
      stringValue(p.input),
    )
  );
}
function recordTitle(item: Activity) {
  if (isCatalogSearch(item)) return "原生工具目录检索";
  const event = stringValue(item.event),
    p = payload(item);
  if (event === "message" && roles.has(stringValue(p.role))) {
    const role = roles.get(stringValue(p.role))!;
    const summary = catalogSummary(p);
    return summary ? role + " · " + summary : role;
  }
  return events.get(event) || stringValue(item.title) || event || "本地记录";
}
export function localTitle(item: Activity) {
  const title = recordTitle(item);
  if (!item.localEnd) return title;
  const end = item.localEnd;
  return (
    title +
    " → " +
    (events.get(end.event) || stringValue(end.title) || end.event)
  );
}
export function localSummary(item: Activity) {
  const p = payload(item);
  const first = Array.isArray(p.content) ? p.content[0] : null;
  const hint = [
    item.event === "message" ? catalogCounts(p).preview.join("、") : "",
    p.name,
    p.query,
    p.model,
    p.cwd,
    p.message,
    property(first, "text"),
    p.call_id,
  ]
    .map(stringValue)
    .find(Boolean);
  return [
    hint?.slice(0, 100),
    "本地 JSONL · 第 " + String(item.sequence) + " 行",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function structured(value: unknown) {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
  try {
    const data: unknown = JSON.parse(value);
    return isRecord(data) || Array.isArray(data) ? data : value;
  } catch {
    return value;
  }
}
