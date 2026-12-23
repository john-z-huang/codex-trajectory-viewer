import type { ResponseItem } from "@codex-trajectory/codex-app-server-protocol";
import { SourceError } from "./location.js";
export type Fields = Record<string, unknown>;
export function object(v: unknown): v is Fields {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
export function str(v: unknown) {
  return typeof v === "string" ? v : "";
}
export function parse(line: string) {
  try {
    const row: unknown = JSON.parse(line);
    if (object(row) && str(row.type) && object(row.payload))
      return { row, kind: str(row.type), payload: row.payload };
  } catch {
    return null;
  }
  return null;
}
export type RecordLine = NonNullable<ReturnType<typeof parse>>;
export class Scope {
  private identified = false;
  private turn: string | null = null;
  constructor(private id: string) {}
  private identify({ kind, payload: p, row }: RecordLine) {
    if (kind === "session_meta") {
      if (p.id !== this.id) throw new SourceError("历史文件线程不匹配");
      this.identified = true;
      this.turn = null;
    }
    this.verify();
    const owner = p.thread_id ?? p.threadId ?? row.thread_id;
    if (owner != null && owner !== this.id)
      throw new SourceError("记录属于其他线程");
  }
  accept(record: RecordLine) {
    this.identify(record);
    const { kind, payload: p, row } = record;
    const explicit = str(p.turn_id) || str(p.turnId) || str(row.turn_id);
    if (
      kind === "turn_context" ||
      (kind === "event_msg" && p.type === "task_started")
    )
      this.turn = explicit || null;
    const current = explicit || this.turn;
    if (
      kind === "event_msg" &&
      ["task_complete", "turn_aborted"].includes(str(p.type))
    )
      this.turn = null;
    return current;
  }
  verify() {
    if (!this.identified) throw new SourceError("无法确认历史文件线程");
  }
}
export function supplement(
  record: RecordLine,
  scope: { threadId: string; turnId: string | null; sequence: number },
) {
  const { row, kind, payload } = record;
  return {
    type: "localHistory" as const,
    id: "local:" + scope.threadId + ":" + scope.sequence,
    ...scope,
    source: "jsonl" as const,
    recordType: kind,
    event: str(payload.type) || kind,
    timestamp: str(row.timestamp) || null,
    raw: row,
  };
}
export type Supplement = ReturnType<typeof supplement>;
// 保留原始响应的协议字段，不对未经验证的历史内容做类型断言。
export const responseLabels: Record<ResponseItem["type"], string> = {
  additional_tools: "附加工具",
  message: "消息",
  agent_message: "代理消息",
  reasoning: "推理记录",
  local_shell_call: "本地命令请求",
  function_call: "函数请求",
  tool_search_call: "工具搜索请求",
  function_call_output: "函数结果",
  custom_tool_call: "自定义工具请求",
  custom_tool_call_output: "自定义工具结果",
  tool_search_output: "工具搜索结果",
  web_search_call: "网络搜索请求",
  image_generation_call: "图片生成请求",
  compaction: "压缩记录",
  configuration_update: "配置变化",
  compaction_trigger: "压缩触发",
  context_compaction: "上下文压缩",
  other: "其他记录",
};
