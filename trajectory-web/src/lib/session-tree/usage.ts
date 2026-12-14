import {
  collectTokenPoint,
  type ThreadEvents,
  type TokenRow,
} from "../trajectory/analysis/token-points.ts";
import {
  indexThread,
  type Contribution,
} from "../trajectory/analysis/token-index.ts";
import { tokenUsage } from "../trajectory/analysis/token-usage.ts";
import type { LogicalTurn, Trajectory } from "../trajectory/index.ts";
import type { TaskTurn } from "./types.ts";

// T3 CodexTurnTokenUsage keeps a thread-wide baseline and separate per-turn
// accumulators. Apply the viewer's stricter response and snapshot checks first.
function collect(
  turn: LogicalTurn,
  thread: ThreadEvents,
  agent: TokenRow["agent"],
) {
  const rows: TokenRow[] = [];
  const base = { turn, agent, rootId: turn.rootTurnId ?? turn.id };
  for (const event of turn.boundaries)
    collectTokenPoint(thread, { ...base, id: event.id }, event);
  for (const activity of turn.activities) {
    const row = { ...base, id: activity.events[0].id, activity };
    for (const event of activity.events) collectTokenPoint(thread, row, event);
    if (activity.events.some((e) => e.facts.token)) rows.push(row);
  }
  return rows;
}

export function assignTurnUsage(
  model: Trajectory,
  turns: TaskTurn[],
  inherited: boolean,
) {
  if (!model.groups.some((g) => g.events.some((e) => e.facts.token))) return;
  // An unmatched group can contain a copied parent or a conflicting child.
  // Its first event must never set the identity of this file's token index.
  const threadId = model.turns[0]?.threadId ?? undefined;
  const agent = {
    threadId: threadId ?? "",
    depth: inherited ? 1 : 0,
    guardian: false,
  };
  const thread: ThreadEvents = { revisions: new Set(), points: [] };
  const index = new Map<string, Contribution>();
  const byTurnId = new Map(
    model.groups.map((turn) => [turn.id, collect(turn, thread, agent)]),
  );
  indexThread(thread, index, inherited ? undefined : threadId);
  for (const turn of turns) {
    const rows = byTurnId.get(turn.id);
    if (rows?.length) turn.usage = tokenUsage(index, rows);
  }
}
