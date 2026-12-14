import type { Trajectory } from "../trajectory/index.ts";
import type { ExecutionRun, TaskTurn } from "./types.ts";

// Only join contiguous attempts with explicit run IDs. A shared root turn
// or identical prompt alone doesn't prove that two turns were retries.
export function executionRuns(turns: TaskTurn[]) {
  const runs: ExecutionRun[] = [];
  for (const turn of turns) {
    let run = runs.at(-1);
    if (!run || !turn.runId || run.nativeId !== turn.runId) {
      run = { id: turn.id, nativeId: turn.runId, attempts: [] };
      runs.push(run);
    }
    const id = turn.attemptId ?? turn.id;
    let attempt = run.attempts.at(-1);
    if (!attempt || attempt.id !== id) {
      attempt = { id, turns: [] };
      run.attempts.push(attempt);
    }
    attempt.turns.push(turn);
  }
  return runs;
}

export function effectiveHistory(
  model: Trajectory,
  all: TaskTurn[],
  warnings: string[],
) {
  const rollbacks = model.groups
    .flatMap((group) => group.events)
    .filter(
      (e) =>
        e.source === "jsonl" &&
        e.facts.type === "thread_rolled_back" &&
        e.threadId === model.turns[0]?.threadId &&
        !e.facts.identityConflict,
    )
    .sort((a, b) => a.locator.position - b.locator.position);
  if (!rollbacks.length) return { turns: all, rolledBack: [] };
  const turns: TaskTurn[] = [];
  const rolledBack: TaskTurn[] = [];
  let next = 0;
  const position = (t: TaskTurn) =>
    t.model.events.find((e) => e.source === "jsonl")?.locator.position ??
    Infinity;
  for (const event of rollbacks) {
    while (next < all.length && position(all[next]) < event.locator.position)
      turns.push(all[next++]);
    const count = event.facts.rolledBackTurns;
    if (
      !count ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > turns.length
    ) {
      warnings.push("回退范围无法确认，保留已加载的原有轮次。");
      continue;
    }
    rolledBack.push(...turns.splice(-count));
  }
  return { turns: turns.concat(all.slice(next)), rolledBack };
}
