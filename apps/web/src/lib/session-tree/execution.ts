// CodexAdapterV2 execution nodes, final-answer completion tracking and terminal
// command projection adapted for immutable rollout evidence (T3 Code, MIT).
import {
  codexBackgroundCommandDetail,
  codexNativeItemRef,
} from "./codex-adapter.ts";
import type { TaskNode, TaskTurn } from "./types.ts";
import type {
  EvidenceEvent,
  LogicalActivity,
  LogicalTurn,
} from "../trajectory/index.ts";
import { commandActivity } from "../trajectory/commands.ts";
import { distinct } from "../trajectory/lifecycle.ts";

const kindMap = {
  user: "request",
  assistant: "answer",
  reasoning: "reasoning",
  tool: "tool",
  file: "tool",
  delegation: "activity",
  context: "context",
  unknown: "context",
  hook: "context",
} as const;
const titles = {
  request: "用户请求",
  reasoning: "思考与计划",
  answer: "助手答复",
  activity: "子代理活动",
};

function nativeRefs(events: EvidenceEvent[]) {
  const thread = events[0].threadId,
    turn = events[0].turnId;
  return {
    nativeThreadRef: thread ? codexNativeItemRef(thread) : undefined,
    nativeTurnRef: turn ? codexNativeItemRef(turn) : undefined,
    nativeItemRefs: distinct(events.map((e) => e.facts.itemId)).map(
      codexNativeItemRef,
    ),
    callIds: distinct(events.map((e) => e.facts.callId)),
  };
}

function backgroundCommand(activity: LogicalActivity, turn: LogicalTurn) {
  if (!commandActivity(activity)) return;
  const events = activity.events;
  const end = turn.boundaries.find(
    (e) =>
      e.source === "jsonl" && ["end", "interrupt"].includes(e.boundary ?? ""),
  );
  const late =
    end &&
    events.find(
      (e) =>
        e.source === "jsonl" &&
        e.locator.position > end.locator.position &&
        (e.phase === "end" || e.phase === "complete"),
    );
  if (late)
    return codexBackgroundCommandDetail({
      command:
        events.find((e) => e.facts.command)?.facts.command ??
        String(activity.display.title),
      exitCode: activity.exitCode,
      aggregatedOutput: late.facts.output,
    });
}

function commandPreview(activity: LogicalActivity) {
  const result = activity.returned ? "调用 → 结果已返回" : "工具活动";
  const ended = activity.executionEnded ? " · 执行已结束" : "";
  return result + ended + " · " + activity.status;
}

function preview(activity: LogicalActivity) {
  const entry = activity.display;
  if (entry.subagentActivity)
    return (
      entry.subagentActivity.label +
      " " +
      (entry.subagentActivity.agentPath ?? "子代理")
    );
  if (activity.kind === "tool" || activity.kind === "file")
    return commandPreview(activity);
  if (typeof entry.text === "string" && entry.text)
    return entry.text.slice(0, 180);
  return [...activity.input, ...activity.output]
    .map((part) => part.text)
    .join("\n")
    .slice(0, 180);
}

function titleOf(kind: TaskNode["kind"], activity: LogicalActivity) {
  if (kind === "context" && activity.events[0].facts.taggedUserMessage) {
    const text = String(activity.display.text).trimStart();
    if (text.startsWith("<environment_context")) return "环境信息";
    if (
      /^(# AGENTS\.md instructions|<INSTRUCTIONS|<user_instructions)/.test(text)
    )
      return "项目指令";
  }
  return kind === "context" || kind === "tool"
    ? String(activity.display.title)
    : titles[kind];
}

// A late registration can be projected as begin → end even when the stored
// order is reversed. The evidence panel always shows physical source order.
function sourceOrder(a: EvidenceEvent, b: EvidenceEvent) {
  if (a.source !== b.source) return a.source === "jsonl" ? -1 : 1;
  return a.locator.position - b.locator.position;
}

function executionNode(
  turn: LogicalTurn,
  activity: LogicalActivity,
  ordinal: number,
): TaskNode {
  const kind = kindMap[activity.kind];
  const background = backgroundCommand(activity, turn);
  return {
    id: activity.id,
    kind,
    ordinal,
    activity,
    inference: activity.inference,
    title: titleOf(kind, activity),
    preview: background ?? preview(activity),
    backgroundCommand: Boolean(background),
    ...nativeRefs(activity.events),
    events: [...activity.events].sort(sourceOrder),
    children: [],
  };
}

function finalAnswerText(activity: LogicalActivity) {
  if (
    activity.kind !== "assistant" ||
    typeof activity.display.text !== "string"
  )
    return;
  // The phase may only be present on item/started. Wait for the body or
  // completion of that same item before treating it as a completed answer.
  const phases = distinct(activity.events.map((e) => e.facts.messagePhase));
  if (
    phases.length === 1 &&
    phases[0] === "final_answer" &&
    activity.events.some((e) => e.phase !== "start") &&
    !activity.warnings.length &&
    !activity.events.some((e) => e.ambiguousIdentity)
  )
    return activity.display.text;
}

function nodesFor(turn: LogicalTurn) {
  const nodes: TaskNode[] = [];
  const completedFinalAnswerTextsByTurn = new Map<string, TaskNode>();
  for (const activity of turn.activities) {
    const text = turn.isTurn && finalAnswerText(activity);
    const earlier = text && completedFinalAnswerTextsByTurn.get(text);
    if (earlier) {
      // T3 suppresses retries. Keep their complete source list on the first answer.
      earlier.events.push(...activity.events);
      earlier.replayed = (earlier.replayed ?? 0) + 1;
      continue;
    }
    const node = executionNode(turn, activity, nodes.length + 1);
    if (text) completedFinalAnswerTextsByTurn.set(text, node);
    nodes.push(node);
  }
  updateRetryEvidence(completedFinalAnswerTextsByTurn.values());
  return nodes;
}
function updateRetryEvidence(answers: Iterable<TaskNode>) {
  for (const node of answers) {
    if (!node.replayed) continue;
    node.events.sort(sourceOrder);
    Object.assign(node, nativeRefs(node.events));
    if (node.activity)
      node.activity = { ...node.activity, events: node.events };
  }
}

function boundaryNode(turn: LogicalTurn): TaskNode | undefined {
  if (!turn.boundaries.length) return;
  return {
    id: turn.id,
    kind: "context",
    ordinal: 0,
    title: "轮次证据",
    preview: turn.status,
    events: turn.boundaries,
    ...nativeRefs(turn.boundaries),
    children: [],
  };
}

function nativeId(turn: LogicalTurn, key: "executionRunId" | "attemptId") {
  const values = distinct(turn.events.map((e) => e.facts[key]));
  return values.length === 1 ? values[0] : undefined;
}

export function projectTurn(turn: LogicalTurn): TaskTurn {
  return {
    id: turn.id,
    turnId: turn.turnId,
    rootTurnId: turn.rootTurnId,
    parentTurnId: turn.parentTurnId,
    model: turn,
    title: turn.title,
    status: turn.status,
    boundary: boundaryNode(turn),
    nodes: nodesFor(turn),
    runId: nativeId(turn, "executionRunId"),
    attemptId: nativeId(turn, "attemptId"),
    promptDropped: turn.events.some((e) => e.facts.promptDropped),
  };
}
