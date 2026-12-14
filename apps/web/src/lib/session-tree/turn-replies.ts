// Adapted from T3 Code ed917ee4b86d, packages/shared/src/{turnFoldReplies,
// orchestrationV2Timeline}.ts (MIT, see public/third-party/t3code-LICENSE.txt).
import { distinct } from "../trajectory/lifecycle.ts";
import type { TaskNode, TaskTurn } from "./types.ts";

const RICH_STRUCTURE_RE = /(?:^#{1,6}\s+\S|^```|^\|.+\|\s*$)/m;
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+\.)\s+\S/gm;

const HOUSEKEEPING_TOOL_RE =
  /(?:^|[._:/-])(?:watch_pull_request|unwatch_pull_request|link_pull_requests?|link_issue|t3_background_wait|taskstop|manage_task|t3_preview_close|preview_close|device_close|t3_thread_organize)$/i;
const MAX_HOUSEKEEPING_TOOLS = 4;
const MIN_ANSWER_LENGTH = 180;

const INTERIM_NARRATION_START_RE =
  /^(?:now )?(?:let me|i(?:['’]ll| will| am|['’]m) (?:now |going to )?(?:check|read|look|inspect|run|search|edit|update|fix|test|verify|start|open|create|write|build|investigate|fetch|pull|push|commit|wait|watch|review|compare|trace|find|grep|scan|query|continue|proceed|try|clean|kill|stop)|i(?:['’]m| am) (?:now |still |currently )?(?:checking|reading|looking|inspecting|running|searching|editing|updating|fixing|testing|verifying|starting|opening|creating|writing|building|investigating|fetching|pulling|pushing|committing|waiting|watching|reviewing|comparing|tracing|finding|grepping|scanning|querying|continuing|proceeding|trying|cleaning|killing|stopping))\b/i;
// "Let me" also opens answers and sign-offs, such as "Let me be clear: ..." or "Let me know ...".
const ANSWER_OPENER_RE =
  /^(?:now )?let me\s+(?:just |briefly )?(?:take a (?:moment|second) to )?(?:know|be (?:clear|honest|direct|upfront|explicit)|summari[sz]e|explain|clarify|recap|answer|restate|reiterate)\b/i;

/** First-person progress notes such as "Let me check" or "I'm running". English only. */
function looksLikeInterimNarration(text: string): boolean {
  const trimmed = text.trim();
  return (
    INTERIM_NARRATION_START_RE.test(trimmed) && !ANSWER_OPENER_RE.test(trimmed)
  );
}

function isShortInterimNarration(text: string): boolean {
  return (
    text.length < 320 &&
    !text.includes("\n\n") &&
    !RICH_STRUCTURE_RE.test(text) &&
    !text.match(LIST_ITEM_RE) &&
    looksLikeInterimNarration(text)
  );
}

/** A short sign-off with no headings, code, tables, or real list. */
function isThinReply(text: string): boolean {
  return (
    text.length <= 260 &&
    !RICH_STRUCTURE_RE.test(text) &&
    (text.match(LIST_ITEM_RE)?.length ?? 0) < 2
  );
}

export function messagePhase(node: TaskNode) {
  const phases = distinct(node.events.map((e) => e.facts.messagePhase));
  if (phases.length === 1) return phases[0];
}

export function asyncReply(node: TaskNode) {
  return (
    node.kind === "answer" &&
    node.events.some((e) => e.facts.messageDelivery === "async")
  );
}

export function interactiveRequest(node: TaskNode) {
  return (
    node.kind === "tool" &&
    node.events.some((e) =>
      /(?:^|[._:/-])(?:request_user_input|askuserquestion|ask_question|request_secret)$/i.test(
        e.facts.name ?? "",
      ),
    )
  );
}

function replyText(node: TaskNode) {
  const text = node.activity?.display.text;
  return typeof text === "string" ? text.trim() : "";
}

function housekeeping(node: TaskNode) {
  return (
    node.kind === "tool" &&
    node.events.some((e) => HOUSEKEEPING_TOOL_RE.test(e.facts.name ?? ""))
  );
}

// Keep a substantive unphased answer visible through reasoning, notifications
// and cleanup calls when the terminal message is only a short sign-off.
function answerBeforeSignOff(nodes: TaskNode[], end: number) {
  const terminal = replyText(nodes[end]);
  if (!isThinReply(terminal)) return;
  let housekeepingTools = 0;
  for (let i = end - 1; i >= 0; i--) {
    const node = nodes[i];
    if (node.kind === "reasoning" || asyncReply(node)) continue;
    if (housekeeping(node) && ++housekeepingTools <= MAX_HOUSEKEEPING_TOOLS)
      continue;
    if (node.kind !== "answer") return;
    const text = replyText(node);
    if (text.length < MIN_ANSWER_LENGTH) continue;
    return substantial(node, text, terminal) ? node : undefined;
  }
}

function substantial(node: TaskNode, text: string, terminal: string) {
  return (
    messagePhase(node) === undefined &&
    text.length >= terminal.length * 1.5 &&
    !isShortInterimNarration(text)
  );
}

function completeReply(node: TaskNode, settled: boolean) {
  if (node.kind !== "answer" || !node.events.some((e) => e.phase !== "start"))
    return false;
  const phase = messagePhase(node);
  return phase === "final_answer" || (settled && phase !== "commentary");
}

// A follow-up request starts its own response even if it keeps the native turn ID.
export function precedingWork(turn: TaskTurn, nodes: TaskNode[]) {
  const covered = new Set<TaskNode>();
  if (!["已完成", "成功", "状态未记录"].includes(turn.status)) return covered;
  const settled = turn.status !== "状态未记录";
  let hasReply = false;
  let retained: TaskNode | undefined;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (node === retained || asyncReply(node)) continue;
    if (node.kind === "request" || interactiveRequest(node)) hasReply = false;
    else if (hasReply) covered.add(node);
    else if (completeReply(node, settled)) {
      hasReply = true;
      retained = answerBeforeSignOff(nodes, i);
    }
  }
  return covered;
}
