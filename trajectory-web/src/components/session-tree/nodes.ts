import type {
  LogicalActivity,
  LogicalTurn,
} from "../../lib/trajectory/index.ts";
import type { TaskNode } from "./types.ts";

const kinds = {
  user: "request",
  assistant: "answer",
  reasoning: "reasoning",
  tool: "tool",
  file: "tool",
  hook: "context",
  delegation: "activity",
  context: "context",
  unknown: "context",
} as const;
const titles = {
  request: "用户请求",
  reasoning: "思考与计划",
  answer: "助手答复",
  activity: "子代理活动",
} as const;
function preview(activity: LogicalActivity) {
  const entry = activity.display;
  if (entry.subagentActivity)
    return `${entry.subagentActivity.label} ${entry.subagentActivity.agentPath ?? "子代理"}`;
  if (activity.kind === "tool" || activity.kind === "file") {
    const result = activity.returned ? "调用 → 结果已返回" : "工具活动";
    const ended = activity.executionEnded ? " · 执行已结束" : "";
    return result + ended + " · " + activity.status;
  }
  if (typeof entry.text === "string" && entry.text)
    return entry.text.slice(0, 180);
  return activity.input
    .concat(activity.output)
    .map((part) => part.text)
    .join("\n")
    .slice(0, 180);
}
export function taskNode(activity: LogicalActivity): TaskNode {
  const kind = kinds[activity.kind];
  return {
    id: activity.id,
    kind,
    activity,
    title:
      kind === "context" || kind === "tool"
        ? String(activity.display.title)
        : titles[kind],
    preview: preview(activity),
    events: activity.events,
  };
}
export function boundaryNode(turn: LogicalTurn): TaskNode | undefined {
  if (!turn.boundaries.length) return;
  return {
    id: turn.id,
    kind: "context",
    title: "轮次证据",
    preview: turn.status,
    events: turn.boundaries,
  };
}
