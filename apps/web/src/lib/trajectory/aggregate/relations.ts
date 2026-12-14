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
  crossesRoots?: boolean;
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
// 同一子轮次可能横跨多条追加命令。仅当两端都确认是该轮次时，
// 才补全中间没有独立轮次 ID 的命令，不能仅按时间选择子轮次。
function linkInteractions(
  runs: Delegation[],
  index: ReturnType<typeof turnIndex>,
) {
  const turns = runs.map((run) => candidates(index, run)[0]);
  let previous = -1;
  for (const [i, run] of runs.entries()) {
    const turn = turns[i];
    if (!turn && index.byParent.has(run.scope.parentTurnId ?? ""))
      previous = -1;
    if (turn) {
      if (previous >= 0 && turns[previous] === turn)
        turns.fill(turn, previous + 1, i);
      previous = i;
    }
    if (!run.scope.untilExclusive) previous = -1;
  }
  return turns;
}
export function anchorsFor(
  child: { agent: Agent; model: Trajectory },
  parent: Trajectory | undefined,
  refs: RelationIndex,
) {
  const matches = new Map<string, Anchor[]>();
  if (!parent) return matches;
  const index = turnIndex(child.model.turns);
  const runs = parent.delegations.filter(
    (run) => run.threadId === child.agent.threadId,
  );
  const turns = linkInteractions(runs, index);
  for (const [i, run] of runs.entries()) {
    const turn = turns[i];
    const row = refs.evidence.get(run.events[0].id);
    if (!row || !turn) continue;
    const list = matches.get(turn.id) ?? [];
    list.push({ run, row });
    matches.set(turn.id, list);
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
// 一次子轮次可能跨多个根轮次。孙代理的直接委派活动能确定执行片段，
// 轮次标题只代表起始位置，不能覆盖该活动的归属。
function parentSegment(parent: AggregateRow | undefined, anchors: Anchor[]) {
  if (!parent) return;
  const commands = anchors.filter(({ row }) => row.turn === parent.turn);
  if (!commands.length) return parent;
  const roots = new Set(commands.map(({ row }) => row.rootId));
  if (roots.size === 1) return commands[0].row;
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
  const segment = parentSegment(parent, anchors);
  const root = parents.root.get(turn.rootTurnId ?? "");
  const conflict =
    lineageConflict(turn, root, segment) || contradictsParent(turn, anchors);
  const stop = turn.boundaries.find(
    (e) =>
      e.source === "jsonl" &&
      (e.boundary === "end" || e.boundary === "interrupt"),
  );
  return {
    rootId: root?.id ?? segment?.rootId,
    parentId: parent?.id,
    conflict: !!conflict,
    anchors,
    stop: stop?.locator.position,
  };
}

function inSegment(anchor: Anchor, event: EvidenceEvent) {
  const { scope } = anchor.run;
  if (scope.split) return !!scope.from && withinWindow(event, scope);
  if (!event.timestamp) return true;
  // 单独记录的完成活动只提供上界，不能把返回时刻当作命令开始。
  if (anchor.run.events[0].phase === "end")
    return (
      !scope.until || Date.parse(event.timestamp) <= Date.parse(scope.until)
    );
  return withinWindow(event, scope);
}
function placementWarning(total: number, matched: number) {
  if (matched > 1) return "委派位置不唯一";
  if (total && !matched) return "不在已确认的委派时间范围内";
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
    crossesRoots:
      !event && new Set(base.anchors.map((a) => a.row.rootId)).size > 1,
    rootId: base.rootId,
    parentId: base.parentId,
    warning: placementWarning(base.anchors.length, matches.length),
  };
}
