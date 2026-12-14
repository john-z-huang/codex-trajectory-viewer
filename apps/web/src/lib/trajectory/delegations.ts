import { property } from "../json-fields.ts";
import type {
  Delegation,
  EvidenceEvent,
  ChildRunScope,
  LogicalTurn,
} from "./types.ts";

function position(event: EvidenceEvent) {
  const ordinal = property(event.entry.rawValue, "rollout_ordinal");
  return typeof ordinal === "number" ? ordinal : event.locator.position;
}
function compare(left: EvidenceEvent[], right: EvidenceEvent[]) {
  const a = left[0],
    b = right[0];
  if (a.source === b.source) return position(a) - position(b);
  if (!a.timestamp || !b.timestamp) return 0;
  return Date.parse(a.timestamp) - Date.parse(b.timestamp);
}
function start(
  events: EvidenceEvent[],
  index: Map<string, EvidenceEvent>,
): Delegation {
  const event = events[0];
  const cause = event.relations.find((relation) => relation.kind === "cause");
  const command = cause && index.get(cause.targetId);
  return {
    threadId: event.facts.delegation!.agentThreadId!,
    events: [...events],
    scope: {
      parentTurnId: event.turnId,
      childTurnId: null,
      from: command?.timestamp ?? event.timestamp,
      until: null,
      multiple: false,
      split: false,
      untilExclusive: false,
    },
  };
}
function finish(run: Delegation, events: EvidenceEvent[]) {
  const event = events[0];
  const { id, kind } = event.facts.delegation!;
  run.scope.until = event.timestamp;
  if (kind === "completed" && id?.startsWith("subagent-completed-"))
    run.scope.childTurnId = id.slice("subagent-completed-".length) || null;
  if (run.events[0] !== event) run.events.push(...events);
}
// The parent may register a subagent after receiving its first completion.
// Only a shared, unambiguous call within this parent turn can bridge the order.
function registeredOrder(groups: EvidenceEvent[][]) {
  const ordered = groups.sort(compare);
  for (let i = 1; i < ordered.length; i++) {
    const start = ordered[i][0],
      end = ordered[i - 1][0];
    if (sameRegistration(start, end))
      [ordered[i - 1], ordered[i]] = [ordered[i], ordered[i - 1]];
  }
  return ordered;
}
function sameRegistration(begin: EvidenceEvent, end: EvidenceEvent) {
  if (begin.phase !== "begin" || end.phase !== "end") return false;
  if (begin.ambiguousIdentity || end.ambiguousIdentity || !begin.turnId)
    return false;
  return (
    begin.turnId === end.turnId &&
    !!end.facts.callId &&
    end.facts.callId === begin.facts.delegation?.id
  );
}
function threadRuns(
  groups: EvidenceEvent[][],
  index: Map<string, EvidenceEvent>,
) {
  const runs: Delegation[] = [];
  let current: Delegation | undefined;
  for (const events of registeredOrder(groups)) {
    const event = events[0];
    if (event.phase === "begin") {
      const next = start(events, index);
      if (current) split(current, next);
      current = next;
      runs.push(current);
    } else if (event.phase === "end") {
      if (
        !current ||
        (!current.scope.split && current.scope.parentTurnId !== event.turnId)
      ) {
        current = start(events, index);
        runs.push(current);
      }
      finish(current, events);
      current = undefined;
    }
  }
  return markMultiple(runs);
}
function split(current: Delegation, next: Delegation) {
  current.scope.until = next.scope.from;
  current.scope.untilExclusive = true;
  current.scope.split = true;
  next.scope.split = true;
}
function markMultiple(runs: Delegation[]) {
  const counts = new Map<string | null, number>();
  for (const { scope } of runs)
    counts.set(scope.parentTurnId, (counts.get(scope.parentTurnId) ?? 0) + 1);
  for (const { scope } of runs)
    scope.multiple = counts.get(scope.parentTurnId)! > 1;
  return runs;
}

/** 按命令顺序划分范围，不能按代理线程把多次交互闭包合并。 */
export function delegationRuns(groups: EvidenceEvent[][]) {
  const index = new Map<string, EvidenceEvent>();
  const threads = new Map<string, EvidenceEvent[][]>();
  for (const group of groups) {
    for (const event of group) index.set(event.id, event);
    const thread = group[0].facts.delegation?.agentThreadId;
    if (!thread) continue;
    const own = threads.get(thread) ?? [];
    own.push(group);
    threads.set(thread, own);
  }
  return [...threads.values()].flatMap((groups) => threadRuns(groups, index));
}

export function withinWindow(
  event: EvidenceEvent,
  scope: ChildRunScope,
): boolean {
  if (!event.timestamp) return false;
  const time = Date.parse(event.timestamp);
  if (scope.from && time < Date.parse(scope.from)) return false;
  if (!scope.until) return !scope.untilExclusive;
  return scope.untilExclusive
    ? time < Date.parse(scope.until)
    : time <= Date.parse(scope.until);
}
export function matchingTurns(turns: LogicalTurn[], scope: ChildRunScope) {
  if (scope.childTurnId)
    return turns.filter(
      (turn) =>
        turn.turnId === scope.childTurnId &&
        (scope.split ||
          !scope.parentTurnId ||
          !turn.parentTurnId ||
          turn.parentTurnId === scope.parentTurnId),
    );
  if (!scope.parentTurnId) return [];
  const candidates = turns.filter(
    (turn) => turn.parentTurnId === scope.parentTurnId,
  );
  if (candidates.length === 1 && !scope.multiple) return candidates;
  if (!scope.from) return [];
  const matching = candidates.filter((turn) =>
    turn.events.some((event) => withinWindow(event, scope)),
  );
  return matching.length === 1 ? matching : [];
}
