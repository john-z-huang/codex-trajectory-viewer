import { property } from "../../lib/json-fields.ts";
import type { SessionEvidenceEvent } from "../session-evidence/index.ts";
import type { TaskNode } from "./types.ts";
import { evidenceGroups, toolNode } from "./tools.ts";
import { isCompletionEvent } from "./completion-links.ts";

export function eventText(event: SessionEvidenceEvent): string {
  const entry = event.entry;
  if (entry.subagentActivity)
    return `${entry.subagentActivity.label} ${entry.subagentActivity.agentPath ?? "子代理"}`;
  if (typeof entry.text === "string" && entry.text) return entry.text;
  return entry.contentParts?.map((part) => part.text ?? "").join("\n") ?? "";
}

export function eventKind(event: SessionEvidenceEvent): TaskNode["kind"] {
  if (event.entry.subagentActivity) return "activity";
  if (event.entry.kind === "user") return "request";
  const type = event.entry.filterType ?? "";
  if (type.includes("reasoning")) return "reasoning";
  if (event.entry.kind === "assistant") return "answer";
  if (["tool-call", "tool-result"].includes(event.entry.kind)) return "tool";
  return "context";
}

const TITLES = {
  request: "用户请求",
  reasoning: "思考与计划",
  answer: "助手答复",
  activity: "子代理活动",
} as const;

function messageNode(events: SessionEvidenceEvent[], id: string): TaskNode {
  const content = events.filter(
    (event) => eventKind(event) !== "context" && !isCompletionEvent(event),
  );
  const event =
    content.find((event) => event.source === "jsonl") ??
    content[0] ??
    events.find(
      (event) => event.source === "jsonl" && !isCompletionEvent(event),
    ) ??
    events[0];
  const kind = eventKind(event);
  return {
    id: `${id}-${events[0].id}`,
    kind,
    title:
      kind === "context" || kind === "tool"
        ? String(event.entry.title)
        : TITLES[kind],
    preview: eventText(event).slice(0, 180),
    events,
  };
}

/** 沿已关联的事件顺序生成节点；仅合并明确的同一条目或调用结果证据。 */
export function turnNodes(
  events: SessionEvidenceEvent[],
  id: string,
): TaskNode[] {
  return evidenceGroups(events).map((records) =>
    records.some((event) => eventKind(event) === "tool")
      ? toolNode(records, id)
      : messageNode(records, id),
  );
}

export function turnStatus(events: SessionEvidenceEvent[]): string {
  const row = events.find(
    (event) =>
      event.entry.kind === "metadata" &&
      property(event.entry.rawValue, "status"),
  );
  const status = property(row?.entry.rawValue, "status");
  const labels: Record<string, string> = {
    completed: "已完成",
    failed: "失败",
    interrupted: "已中断",
    inProgress: "进行中",
    in_progress: "进行中",
  };
  if (typeof status === "string")
    return Object.hasOwn(labels, status) ? labels[status] : status;
  return (
    [...events].reverse().map(lifecycleStatus).find(Boolean) ?? "状态未记录"
  );
}

const LIFECYCLE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  task_complete: "已完成",
  task_completed: "已完成",
  turn_complete: "已完成",
  turn_completed: "已完成",
  turn_aborted: "已中断",
  task_interrupted: "已中断",
});

export function lifecycleStatus(
  event: SessionEvidenceEvent,
): string | undefined {
  const payload = property(event.entry.record, "payload");
  const type =
    property(payload, "type") ?? property(event.entry.record, "type");
  if (typeof type === "string" && Object.hasOwn(LIFECYCLE_LABELS, type))
    return LIFECYCLE_LABELS[type];
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return undefined;
  const key = Object.keys(payload).find((key) =>
    Object.hasOwn(LIFECYCLE_LABELS, key),
  );
  return key ? LIFECYCLE_LABELS[key] : undefined;
}
