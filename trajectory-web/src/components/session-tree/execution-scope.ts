import { property } from "../../lib/json-fields.ts";
import type { SessionEvidenceEvent } from "../session-evidence/index.ts";
import type { ChildRunScope, TaskTreeModel, TaskTurn } from "./types.ts";
import { lifecycleStatus, turnNodes, turnStatus } from "./nodes.ts";

function lineageValues(event: SessionEvidenceEvent, field: string): unknown[] {
  const payload = property(event.entry.record, "payload");
  const started =
    property(payload, "task_started") ??
    property(payload, "turn_started") ??
    payload;
  return [
    property(event.entry.rawValue, field),
    property(started, field),
    property(property(started, "turn_attribution"), field),
  ];
}

export function turnLineage(
  events: SessionEvidenceEvent[],
  field: "parent_turn_id" | "root_turn_id",
): string | null {
  const values = events.flatMap((event) => lineageValues(event, field));
  return (
    values.find(
      (value): value is string => typeof value === "string" && value.length > 0,
    ) ?? null
  );
}

function withinWindow(
  event: SessionEvidenceEvent,
  scope: ChildRunScope,
): boolean {
  if (!event.timestamp) return false;
  const time = Date.parse(event.timestamp);
  if (scope.from && time < Date.parse(scope.from)) return false;
  if (!scope.until) return true;
  return scope.untilExclusive
    ? time < Date.parse(scope.until)
    : time <= Date.parse(scope.until);
}

function scopedTurns(tree: TaskTreeModel, scope: ChildRunScope): TaskTurn[] {
  if (scope.childTurnId) return exactTurns(tree, scope.childTurnId);
  if (!scope.parentTurnId) return [];
  const candidates = tree.turns.filter(
    (turn) => turn.parentTurnId === scope.parentTurnId,
  );
  if (candidates.length === 1 && !scope.multiple) return candidates;
  if (!scope.from) return [];
  const matching = candidates.filter((turn) =>
    turn.nodes.some((node) =>
      node.events.some((event) => withinWindow(event, scope)),
    ),
  );
  return matching.length === 1 ? matching : [];
}

function exactTurns(tree: TaskTreeModel, turnId: string): TaskTurn[] {
  const turns = tree.turns.filter((turn) => turn.turnId === turnId);
  if (turns.length) return turns;
  const events = tree.context
    .flatMap((node) => node.events)
    .filter((event) => event.turnId === turnId);
  if (!events.length) return [];
  const id = `scoped-${turnId}`;
  return [
    {
      id,
      turnId,
      title: "本次子代理轮次（SQLite 补充）",
      parentTurnId: turnLineage(events, "parent_turn_id"),
      rootTurnId: turnLineage(events, "root_turn_id"),
      status: turnStatus(events),
      nodes: turnNodes(events, id),
    },
  ];
}

function sliceTurn(turn: TaskTurn, scope: ChildRunScope): TaskTurn {
  const bounded = stopAtCompletion(turn);
  if (!scope.split) return bounded;
  // 同轮内多次发消息时，缺失时间的正文不跨交互段展示；完整证据仍在原来源页面。
  if (!scope.from) return { ...turn, nodes: [] };
  const events = bounded.nodes
    .flatMap((node) => node.events)
    .filter((event) => withinWindow(event, scope));
  return {
    ...turn,
    nodes: turnNodes(events, turn.id),
    status: turnStatus(
      events.filter((event) => event.entry.kind !== "metadata"),
    ),
  };
}

function stopAtCompletion(turn: TaskTurn): TaskTurn {
  const events = turn.nodes.flatMap((node) => node.events);
  const terminal = events.filter(
    (event) => event.source === "jsonl" && lifecycleStatus(event),
  );
  if (!terminal.length) return turn;
  const lastLine = terminal.reduce(
    (line, event) => Math.min(line, event.entry.lineNumber),
    Infinity,
  );
  // 停止后仍可能追加通知；JSONL 物理边界避免把这些内容带入已结束的执行。
  const bounded = events.filter(
    (event) => event.source === "sqlite" || event.entry.lineNumber <= lastLine,
  );
  return { ...turn, nodes: turnNodes(bounded, turn.id) };
}

/** 先用轮次标识限定任务，再在同一运行内按命令边界切片；绝不回退到整个子代理历史。 */
export function scopeTaskTree(
  tree: TaskTreeModel,
  scope?: ChildRunScope,
): TaskTreeModel {
  if (!scope) return tree;
  const turns = scopedTurns(tree, scope)
    .map((turn) => sliceTurn(turn, scope))
    .filter((turn) => turn.nodes.length);
  const nodeIds = new Set(
    turns.flatMap((turn) => turn.nodes.map((node) => node.id)),
  );
  return {
    turns,
    context: [],
    children: tree.children.filter(
      (child) => child.nodeId && nodeIds.has(child.nodeId),
    ),
    notice: turns.length
      ? "仅展示本次父代理命令对应的执行片段；其它轮次保留在各自的委派位置。"
      : "尚未找到可明确关联本次命令的子代理轮次。可继续加载记录；不会展示该子代理的其它会话内容。",
  };
}
