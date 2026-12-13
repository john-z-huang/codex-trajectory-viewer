import type { Agent } from "../aggregate/agent-graph.ts";
import type {
  AggregateRow,
  AggregatedSessionTrajectory as Model,
} from "../aggregate/model.ts";
import type { EvidenceEvent, LogicalTurn } from "../types.ts";
import { isWaitName } from "../relations.ts";
import { isModelBoundary } from "../token-fields.ts";
import { clip, contains, type Interval } from "./intervals.ts";

export interface Segment {
  row: AggregateRow;
  groupId: string;
  agent: Agent;
  // 委派由发起人记录，运行区间归属于被委派的线程。
  target?: Agent;
  replyTo?: Agent;
  result?: AggregateRow;
  start: number | null;
  end: number | null;
  span: Interval | null;
  points: number[];
  conflict: boolean;
  uncertain: boolean;
  tool?: string;
  wait: boolean;
  status: string;
  model?: string;
  effort?: string;
}
export function eventsOf(row: AggregateRow) {
  return row.activity?.events ?? row.turn.boundaries;
}
function millis(time?: string | null) {
  const value = time ? Date.parse(time) : NaN;
  return Number.isFinite(value) ? value : null;
}
function unique(values: (string | undefined | null)[]) {
  const names = new Set(values.filter(Boolean));
  return names.size === 1 ? ([...names][0] ?? undefined) : undefined;
}
function metadata(events: EvidenceEvent[]) {
  return {
    model: unique(events.map((e) => e.facts.model)),
    effort: unique(events.map((e) => e.facts.reasoningEffort)),
  };
}
function operation({ facts: { name } }: EvidenceEvent) {
  return isWaitName(name) ? "wait" : name;
}
function isPatch(event: EvidenceEvent) {
  return (
    event.facts.type === "patch_apply_begin" ||
    event.facts.type === "patch_apply_end"
  );
}
function isCall(events: EvidenceEvent[]) {
  return events.some((e) => e.phase === "request" || isPatch(e));
}
function isAgentWait(events: EvidenceEvent[]) {
  // MCP、动态工具或自定义工具的名称不能单独证明代理正在等待。
  const types = events.map((e) =>
    (e.facts.itemType ?? e.facts.type).toLowerCase(),
  );
  if (types.some((type) => /^(?:mcp|dynamic|custom_tool)/.test(type)))
    return false;
  return types.some(
    (type) => type === "function_call" || type === "collabagenttoolcall",
  );
}
function toolName(row: AggregateRow) {
  const activity = row.activity;
  if (!activity) return;
  if (activity.kind === "file")
    return isCall(activity.events) ? "apply_patch" : undefined;
  if (activity.kind !== "tool") return;
  if (
    activity.events.every(
      (e) => e.phase === "return" || e.facts.type === "functionCallOutput",
    )
  )
    return;
  return callName(activity.events);
}
function callName(events: EvidenceEvent[]) {
  const name = unique(events.map(operation));
  if (name) return name;
  const type = events.find((e) => e.phase === "begin" || e.phase === "end")
    ?.facts.type;
  return (
    type?.replace(/_(begin|end)$/, "") ?? events[0].facts.itemType ?? "类型未知"
  );
}
function interaction(model: Model, row: AggregateRow) {
  const run = model.runs.get(row.id);
  if (!run || unconfirmed(row)) return {};
  const target = model.graph.agents.get(run.threadId);
  if (
    target &&
    target.threadId === row.agent.parentThreadId &&
    run.events[0].facts.delegation!.kind === "interacted"
  )
    return { replyTo: target };
  if (target?.parentThreadId !== row.agent.threadId) return {};
  // scope.until 也可能只是下一次交互。只接纳真实的结束阶段。
  const end = run.events.find((e) => e.phase === "end");
  const result = end && model.evidence.get(end.id);
  return { target, result: result !== row ? result : undefined };
}
function recordedTimes(events: EvidenceEvent[]) {
  const times = new Set<number>();
  for (const { facts, timestamp } of events) {
    for (const time of [timestamp, facts.startedAt, facts.endedAt]) {
      const t = millis(time);
      if (t !== null) times.add(t);
    }
  }
  return [...times];
}
function hasConflict(row: AggregateRow) {
  const life = row.activity ?? row.turn;
  return !!row.timeConflict || life.warnings.some((s) => /时间|耗时/.test(s));
}
function unresolvedCall(row: AggregateRow) {
  const a = row.activity;
  if (!a || !(a.kind === "tool" || (a.kind === "file" && isCall(a.events))))
    return false;
  return (
    !row.turn.isTurn || !a.events.some((e) => e.facts.callId || e.facts.itemId)
  );
}
function unconfirmed(row: AggregateRow) {
  if (unresolvedCall(row)) return true;
  return eventsOf(row).some(
    (e) =>
      e.ambiguousIdentity ||
      e.facts.identityConflict ||
      (e.threadId != null && e.threadId !== row.agent.threadId),
  );
}
function phaseTime(row: AggregateRow, phase: "request" | "return") {
  return millis(
    unique(
      eventsOf(row)
        .filter((e) => e.phase === phase)
        .map((e) => e.timestamp),
    ),
  );
}
function reversed(start: number | null, end: number | null) {
  return start !== null && end !== null && start > end;
}
function timingConflict(
  start: number | null,
  end: number | null,
  call: { request: number | null; response: number | null; wait: boolean },
) {
  const { request, response, wait } = call;
  return (
    reversed(request, start) ||
    reversed(request, end) ||
    reversed(start, end) ||
    reversed(start, response) ||
    (wait && reversed(end, response))
  );
}
function timeBounds(
  row: AggregateRow,
  result: AggregateRow | undefined,
  wait: boolean,
) {
  const life = row.activity ?? row.turn;
  const start = millis(life.startedAt);
  const finish = result?.activity ?? life;
  const request = phaseTime(row, "request");
  const response = phaseTime(row, "return");
  const end = millis(finish.endedAt) ?? (wait ? response : null);
  const conflict =
    hasConflict(row) ||
    !!(result && hasConflict(result)) ||
    timingConflict(start, end, { request, response, wait });
  return { start, end, conflict, status: finish.status };
}
function timing(
  row: AggregateRow,
  result: AggregateRow | undefined,
  wait: boolean,
) {
  const bounds = timeBounds(row, result, wait);
  const { start, end, conflict } = bounds;
  const events = eventsOf(row);
  const uncertain = unconfirmed(row) || !!(result && unconfirmed(result));
  const span =
    !uncertain && !conflict && start !== null && end !== null
      ? { start, end }
      : null;
  const points = recordedTimes(events);
  if (result && end !== null) points.push(end);
  return { ...bounds, span, points, uncertain };
}
function describe(model: Model, row: AggregateRow, groupId: string): Segment {
  const tool = toolName(row);
  const wait = tool === "wait" && isAgentWait(eventsOf(row));
  const { target, result, replyTo } = interaction(model, row);
  return {
    row,
    agent: target ?? row.agent,
    groupId,
    tool,
    wait,
    target,
    replyTo,
    result,
    ...timing(row, result, wait),
  };
}
function applyMetadata(segment: Segment, context: ReturnType<typeof metadata>) {
  const events = eventsOf(segment.row);
  if (segment.target) {
    segment.model = unique(events.map((e) => e.facts.delegation?.model));
    segment.effort = unique(
      events.map((e) => e.facts.delegation?.reasoningEffort),
    );
    return;
  }
  const direct = metadata(events);
  segment.model = direct.model ?? context.model;
  segment.effort = direct.effort ?? context.effort;
}
function appendTurn(output: Segment[], turn: LogicalTurn, own: Segment[]) {
  const stable =
    turn.isTurn && !turn.events.some((e) => isModelBoundary(e.facts.type));
  const context = metadata(
    stable ? turn.events.filter((e) => e.facts.type === "turn_context") : [],
  );
  for (const segment of own) {
    applyMetadata(segment, context);
    output.push(segment);
  }
}
export function executionSegments(model: Model) {
  const segments: Segment[] = [];
  const turns = new Map<LogicalTurn, Segment[]>();
  for (const group of model.groups) {
    if (group.root) {
      const row: AggregateRow = {
        id: group.id,
        agent: group.agent,
        turn: group.root,
        rootId: group.id,
        time: group.root.startedAt,
      };
      turns.set(group.root, [describe(model, row, group.id)]);
    }
    for (const row of group.rows) {
      let list = turns.get(row.turn);
      if (!list) turns.set(row.turn, (list = []));
      list.push(describe(model, row, group.id));
    }
  }
  for (const [turn, items] of turns) appendTurn(segments, turn, items);
  return segments;
}
// 跨根轮次的标题仅定位首轮。完整子轮次可在全局计时，不能拆给首轮。
export function forRootTurn(item: Segment): Segment {
  if (!item.row.crossesRoots) return item;
  return {
    ...item,
    span: null,
    end: null,
    points: item.start === null ? [] : [item.start],
  };
}
export function inRange(item: Segment, range: Interval) {
  if (item.span) return !!clip(item.span, range);
  return item.points.some((t) => contains(range, t));
}
export function extent(items: readonly Segment[], range?: Interval) {
  let start = Infinity,
    end = -Infinity;
  for (const item of items) {
    for (const t of item.points) {
      if (range && !contains(range, t)) continue;
      start = Math.min(t, start);
      end = Math.max(t, end);
    }
  }
  return start === Infinity ? null : { start, end };
}
