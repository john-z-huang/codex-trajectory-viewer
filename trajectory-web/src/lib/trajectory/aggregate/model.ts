import type {
  LogicalTurn,
  LogicalActivity,
  Trajectory,
  Delegation,
} from "../index.ts";
import type { Agent, AgentGraph } from "./agent-graph.ts";
import {
  anchorsFor,
  lineage,
  placement,
  type AggregateRow,
  type RelationIndex,
  type Placement,
} from "./relations.ts";
import { orderedRows } from "./ordering.ts";

export interface AggregateGroup {
  id: string;
  root?: LogicalTurn;
  agent: Agent;
  rows: AggregateRow[];
}
interface Context {
  graph: AgentGraph;
  models: ReadonlyMap<string, Trajectory>;
  refs: RelationIndex;
  groups: Map<string, AggregateGroup>;
  unassigned: Map<string, AggregateGroup>;
  warnings: Set<string>;
}
function rowFor(
  agent: Agent,
  turn: LogicalTurn,
  activity?: LogicalActivity,
): AggregateRow {
  const item = activity ?? turn;
  return {
    agent,
    turn,
    activity,
    id: item.id,
    timeConflict: !!(
      item.startedAt &&
      item.endedAt &&
      Date.parse(item.startedAt) > Date.parse(item.endedAt)
    ),
    // 子轮次没有开始时间时，不能用结束时间把整轮活动排到后面。
    time:
      item.startedAt ??
      activity?.events.find((e) => e.timestamp)?.timestamp ??
      null,
  };
}
function place(context: Context, row: AggregateRow, location: Placement) {
  Object.assign(row, location);
  const { agent, turn, activity } = row;
  const assigned = context.groups.get(row.rootId ?? "");
  if (!assigned) {
    let group = context.unassigned.get(agent.threadId);
    if (!group) {
      group = {
        id: JSON.stringify(["unassigned", agent.threadId]),
        agent,
        rows: [],
      };
      context.unassigned.set(agent.threadId, group);
    }
    group.rows.push(row);
    if (turn.isTurn) row.warning ??= "无法确认根轮次";
  } else if (activity || assigned.root !== turn) assigned.rows.push(row);
  indexRow(context, row);
}
function indexRow(context: Context, row: AggregateRow) {
  const { activity, turn, agent } = row;
  if (!activity && turn.turnId)
    context.refs.turns.get(agent.threadId)!.set(turn.turnId, row);
  for (const event of activity?.events ?? turn.boundaries)
    context.refs.evidence.set(event.id, row);
}
function projectAgent(context: Context, agent: Agent, model: Trajectory) {
  const { refs, graph, models } = context;
  const root = graph.rootThreadId === agent.threadId;
  const parent = agent.parentThreadId ?? "";
  refs.turns.set(agent.threadId, new Map());
  const matches = anchorsFor({ agent, model }, models.get(parent), refs);
  const parents = {
    root: refs.turns.get(graph.rootThreadId)!,
    direct: refs.turns.get(parent),
  };
  for (const turn of model.turns) {
    if (root)
      context.groups.set(turn.id, { id: turn.id, root: turn, rows: [], agent });
    const base = lineage(turn, matches.get(turn.id) ?? [], parents);
    place(
      context,
      rowFor(agent, turn),
      root ? { rootId: turn.id } : placement(base),
    );
    for (const activity of turn.activities) {
      const location = root
        ? { rootId: turn.id }
        : placement(base, activity.events[0]);
      place(context, rowFor(agent, turn, activity), location);
    }
  }
  for (const turn of model.unassigned) {
    for (const activity of turn.activities)
      place(context, rowFor(agent, turn, activity), {});
  }
}
function firstExecutions(rows: Map<string, AggregateRow>) {
  const executions = new Map<string, AggregateRow>();
  for (const row of rows.values()) {
    if (row.delegationId && !executions.has(row.delegationId))
      executions.set(row.delegationId, row);
  }
  return executions;
}
function runIndex(context: Context) {
  const runs = new Map<string, Delegation>();
  for (const model of context.models.values()) {
    for (const run of model.delegations) {
      const first = run.events[0];
      const row = context.refs.evidence.get(first.id);
      if (row) runs.set(row.id, run);
    }
  }
  return runs;
}
function commands(refs: RelationIndex) {
  const byCall = new Map<string, AggregateRow[]>();
  for (const [id, row] of refs.evidence) {
    const first = row.activity?.events[0];
    if (first?.id !== id || !first.facts.delegation || first.ambiguousIdentity)
      continue;
    const cause = first.relations.find((r) => r.kind === "cause");
    const source = cause && refs.evidence.get(cause.targetId);
    if (!source) continue;
    const list = byCall.get(source.id) ?? [];
    list.push(row);
    byCall.set(source.id, list);
  }
  return byCall;
}
export function aggregateTrajectory(
  graph: AgentGraph,
  models: ReadonlyMap<string, Trajectory>,
) {
  const context: Context = {
    graph,
    models,
    groups: new Map(),
    unassigned: new Map(),
    warnings: new Set(graph.warnings),
    refs: { evidence: new Map(), turns: new Map() },
  };
  for (const agent of graph.agents.values()) {
    const model = models.get(agent.threadId);
    if (model) projectAgent(context, agent, model);
  }
  const groups = [...context.groups.values(), ...context.unassigned.values()];
  let activityCount = 0;
  const rows = new Map<string, AggregateRow>();
  for (const group of groups) {
    group.rows = orderedRows(group.rows, context.warnings);
    for (const row of group.rows) {
      rows.set(row.id, row);
      if (row.activity) activityCount++;
    }
  }
  return {
    graph,
    groups,
    rows,
    evidence: context.refs.evidence,
    executions: firstExecutions(rows),
    runs: runIndex(context),
    commands: commands(context.refs),
    activityCount,
    warnings: [...context.warnings],
  };
}
export type AggregatedSessionTrajectory = ReturnType<
  typeof aggregateTrajectory
>;
export type { AggregateRow };
