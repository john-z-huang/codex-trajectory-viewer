import type {
  LogicalTurn,
  LogicalActivity,
  Delegation,
  Trajectory,
  EvidenceEvent,
} from "../index.ts";
import { matchingTurns, withinWindow } from "../delegations.ts";
import type { Agent } from "./agent-graph.ts";

export interface Placement {
  rootId?: string;
  delegationId?: string;
  parentId?: string;
  warning?: string;
}
export interface AggregateRow extends Placement {
  id: string;
  agent: Agent;
  turn: LogicalTurn;
  activity?: LogicalActivity;
  time: string | null;
  timeConflict?: boolean;
}
interface Anchor {
  run: Delegation;
  row: AggregateRow;
}
export interface RelationIndex {
  // The outer map always addresses the owning thread; IDs are local only inside it.
  turns: Map<string, Map<string, AggregateRow>>;
  evidence: Map<string, AggregateRow>;
}
export function turnIndex(turns: LogicalTurn[]) {
  const byId = new Map<string, LogicalTurn[]>();
  const byParent = new Map<string, LogicalTurn[]>();
  for (const turn of turns) {
    if (turn.turnId) byId.set(turn.turnId, [turn]);
    if (!turn.parentTurnId) continue;
    const list = byParent.get(turn.parentTurnId) ?? [];
    list.push(turn);
    byParent.set(turn.parentTurnId, list);
  }
  return { byId, byParent };
}
function candidates(index: ReturnType<typeof turnIndex>, run: Delegation) {
  const { childTurnId, parentTurnId } = run.scope;
  const turns = childTurnId
    ? index.byId.get(childTurnId)
    : index.byParent.get(parentTurnId ?? "");
  // 完成 ID 与父轮次矛盾时仍交给归属检查，不能静默退回到另一个父轮次。
  return childTurnId ? (turns ?? []) : matchingTurns(turns ?? [], run.scope);
}
export function anchorsFor(
  child: { agent: Agent; model: Trajectory },
  parent: Trajectory | undefined,
  refs: RelationIndex,
) {
  const matches = new Map<string, Anchor[]>();
  if (!parent) return matches;
  const index = turnIndex(child.model.turns);
  for (const run of parent.delegations) {
    if (run.threadId !== child.agent.threadId) continue;
    const row = refs.evidence.get(run.events[0].id);
    if (!row) continue;
    for (const turn of candidates(index, run)) {
      const list = matches.get(turn.id) ?? [];
      list.push({ run, row });
      matches.set(turn.id, list);
    }
  }
  return matches;
}

export interface Lineage {
  rootId?: string;
  parentId?: string;
  conflict?: boolean;
  anchors: Anchor[];
  stop?: number;
}
function contradictsParent(turn: LogicalTurn, anchors: Anchor[]) {
  return anchors.some(
    ({ run: { scope } }) =>
      !scope.split &&
      scope.parentTurnId &&
      turn.parentTurnId &&
      scope.parentTurnId !== turn.parentTurnId,
  );
}
function lineageConflict(
  turn: LogicalTurn,
  root?: AggregateRow,
  parent?: AggregateRow,
) {
  return (
    turn.warnings.some((w) => /^(root|parent)TurnId/.test(w)) ||
    (root && parent?.rootId && parent.rootId !== root.id) ||
    (turn.rootTurnId && !root)
  );
}
export function lineage(
  turn: LogicalTurn,
  anchors: Anchor[],
  parents: {
    root: Map<string, AggregateRow>;
    direct?: Map<string, AggregateRow>;
  },
): Lineage {
  const parent = parents.direct?.get(turn.parentTurnId ?? "");
  const root = parents.root.get(turn.rootTurnId ?? "");
  const conflict =
    lineageConflict(turn, root, parent) || contradictsParent(turn, anchors);
  const stop = turn.boundaries.find(
    (e) =>
      e.source === "jsonl" &&
      (e.boundary === "end" || e.boundary === "interrupt"),
  );
  return {
    rootId: root?.id ?? parent?.rootId,
    parentId: parent?.id,
    conflict: !!conflict,
    anchors,
    stop: stop?.locator.position,
  };
}

function inSegment(anchor: Anchor, event: EvidenceEvent) {
  const { scope } = anchor.run;
  return !scope.split || (!!scope.from && withinWindow(event, scope));
}
function fromAnchor(anchor: Anchor, base: Lineage): Placement {
  const { row, run } = anchor;
  if (
    !run.scope.split &&
    base.rootId &&
    row.rootId &&
    row.rootId !== base.rootId
  )
    return { warning: "委派与根轮次冲突" };
  return {
    rootId: row.rootId ?? base.rootId,
    parentId: row.turn.id,
    delegationId: row.id,
  };
}

function afterStop(base: Lineage, event?: EvidenceEvent) {
  return (
    base.stop && event?.source === "jsonl" && event.locator.position > base.stop
  );
}
export function placement(base: Lineage, event?: EvidenceEvent): Placement {
  if (base.conflict) return { warning: "轮次归属冲突或根轮次尚未读取" };
  if (afterStop(base, event)) return { warning: "轮次停止后追加的记录" };
  const matches = event
    ? base.anchors.filter((a) => inSegment(a, event))
    : base.anchors;
  if (matches.length === 1) return fromAnchor(matches[0], base);
  if (base.anchors.some((a) => a.run.scope.split) && event)
    return { warning: "无法确认本次交互的时间范围" };
  return {
    rootId: base.rootId,
    parentId: base.parentId,
    warning: matches.length > 1 ? "委派位置不唯一" : undefined,
  };
}
