import type {
  ContentPart,
  TimelineDisplayFields,
} from "../../types/timeline.ts";
import type { EvidenceEvent, LogicalActivity, Facts } from "./types.ts";
import { consistent, distinct, lifecycle } from "./lifecycle.ts";

function parts(entry: TimelineDisplayFields): ContentPart[] {
  if (entry.contentParts?.length) return [...entry.contentParts];
  return typeof entry.text === "string" && entry.text
    ? [{ text: entry.text, kind: entry.markdown ? "markdown" : "plain" }]
    : [];
}
function block(label: string, text?: string | null): ContentPart[] {
  return text ? [{ label, text, kind: "plain" }] : [];
}
function contentEvent(events: EvidenceEvent[]) {
  const priority = [
    "request",
    "content",
    "snapshot",
    "begin",
    "end",
    "complete",
    "return",
  ];
  for (const phase of priority) {
    const event = events.find((candidate) => candidate.phase === phase);
    if (event) return event;
  }
  return events[0];
}
function selected(events: EvidenceEvent[], warnings: string[]) {
  return (field: keyof Facts, label: string) => {
    const values = distinct(
      events
        .map((event) => event.facts[field])
        .filter(
          (value): value is string => typeof value === "string" && value !== "",
        ),
    );
    if (values.length > 1) warnings.push(`${label}冲突，请核对来源记录。`);
    return values[0];
  };
}
function outputParts(events: EvidenceEvent[], result?: string) {
  if (!result) return [];
  const execution = events.some(
    (event) =>
      event.facts.name === "exec_command" ||
      event.facts.name === "functions.exec_command" ||
      event.facts.type === "exec_command_end" ||
      event.facts.type === "commandExecution" ||
      event.facts.itemType === "CommandExecution",
  );
  if (execution) return block("命令输出", result);
  const source = events.find(
    (event) =>
      (event.phase === "return" || event.facts.type === "mcp_tool_call_end") &&
      event.facts.output === result,
  );
  return source ? parts(source.entry) : block("输出", result);
}
function toolContent(
  events: EvidenceEvent[],
  warnings: string[],
  error: string | null,
) {
  const field = selected(events, warnings);
  const args = field("arguments", "参数");
  const command = field("command", "命令");
  const changes = field("changes", "文件变更");
  // Hook 开始记录的 entries 是运行中的快照，只有完成记录提供最终结果。
  const result =
    events[0].kind === "hook"
      ? events.find((event) => event.phase === "end")?.facts.output
      : field("output", "结果");
  const stderr = field("stderr", "标准错误");
  const input = [
    ...block("参数", args),
    ...block("命令", command),
    ...block("文件变更", changes),
  ];
  const output = outputParts(events, result);
  if (stderr && stderr !== result) output.push(...block("标准错误", stderr));
  if (error && error !== stderr) output.push(...block("错误", error));
  return { input, output };
}
function messageContent(
  events: EvidenceEvent[],
  primary: EvidenceEvent,
  warnings: string[],
) {
  const display = { ...primary.entry };
  if (primary.kind === "context" && primary.facts.taggedUserMessage) {
    display.kind = "metadata";
    display.title = "用户消息附带的上下文";
    display.markdown = false;
  }
  const body = events.find((event) => event.facts.body)?.facts.body;
  if (body && primary.facts.itemType) {
    display.text = body;
    display.markdown = primary.kind === "user" || primary.kind === "assistant";
  }
  if (["assistant", "user"].includes(primary.kind)) {
    const values = events.map((e) =>
      e.facts.itemType
        ? e.facts.body
        : parts(e.entry)
            .map((part) => part.text)
            .join("\n"),
    );
    consistent(values.filter(Boolean), "消息正文", warnings);
  }
  const content = parts(display);
  return {
    display,
    input: primary.kind === "user" ? content : [],
    output: primary.kind === "user" ? [] : content,
  };
}
function content(
  events: EvidenceEvent[],
  warnings: string[],
  error: string | null,
) {
  const primary = contentEvent(events);
  if (!["tool", "file", "hook"].includes(primary.kind))
    return messageContent(events, primary, warnings);
  const { input, output } = toolContent(events, warnings, error);
  const display = { ...primary.entry };
  if (events.length > 1 || primary.entry.kind === "event") {
    const blocks = [...input, ...output];
    if (blocks.length) display.contentParts = blocks;
  }
  if (primary.kind === "file") display.title = "文件变更";
  return { display, input, output };
}

function executionEnd(event: EvidenceEvent) {
  if (event.phase === "return") return false;
  if (event.phase === "end" || event.phase === "complete") return true;
  if (event.facts.endedAt || event.facts.exitCode != null) return true;
  return ["failed", "completed", "declined", "interrupted"].includes(
    event.facts.status ?? "",
  );
}
export function activity(
  events: EvidenceEvent[],
  groupId: string,
): LogicalActivity {
  const first = events[0];
  const time = lifecycle(events);
  const exitCode = consistent(
    events.map((event) => event.facts.exitCode),
    "退出码",
    time.warnings,
  );
  const error = selected(events, time.warnings)("error", "错误") ?? null;
  const kind = events.some((event) => event.kind === "file")
    ? "file"
    : first.kind;
  return {
    id: JSON.stringify([groupId, first.activityKey ?? first.id]),
    threadId: first.threadId,
    turnId: first.turnId,
    kind,
    events,
    ...time,
    exitCode,
    error,
    returned: events.some((event) => event.phase === "return"),
    executionEnded: events.some(executionEnd),
    relations: events.flatMap((event) => event.relations),
    ...content(events, time.warnings, error),
  };
}
