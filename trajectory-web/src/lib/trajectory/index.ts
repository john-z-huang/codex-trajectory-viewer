import { groupEvents } from "./groups.ts";
import { jsonlEvents, sqliteEvents } from "./records.ts";
import { activityGroups } from "./relations.ts";
import { sourceWarnings } from "./warnings.ts";
import { consistent, distinct, lifecycle } from "./lifecycle.ts";
import { activity } from "./activity.ts";
import { delegationRuns, matchingTurns, withinWindow } from "./delegations.ts";
import type {
  EvidenceInput,
  EvidenceEvent,
  LogicalTurn,
  TurnGroup,
  ChildRunScope,
  Delegation,
} from "./types.ts";
export type * from "./types.ts";

function projectTurn(
  group: TurnGroup,
  buckets: EvidenceEvent[][],
  runs: Map<string, Delegation>,
): LogicalTurn {
  const boundaries = group.isTurn ? group.events.filter((e) => e.boundary) : [];
  const time = lifecycle(boundaries);
  const lineage = (key: "parentTurnId" | "rootTurnId") =>
    consistent(
      group.events.map((event) => event.facts[key]),
      key,
      time.warnings,
    );
  const activities = buckets.flatMap((events) => {
    const run = runs.get(events[0].id);
    if (!run) return [activity(events, group.id)];
    if (run.events[0] !== events[0]) return [];
    return [activity(run.events, group.id)];
  });
  if (time.status === "已中断") markInterruptedCommands(activities);
  return {
    ...group,
    ...time,
    boundaries,
    activities,
    parentTurnId: lineage("parentTurnId"),
    rootTurnId: lineage("rootTurnId"),
  };
}

// 轮次停止后进程仍可能返回，不能用轮次的终点补造退出码、命令结束时间或耗时。
function markInterruptedCommands(activities: LogicalTurn["activities"]) {
  for (const entry of activities) {
    if (
      entry.executionEnded ||
      !["进行中", "状态未记录"].includes(entry.status)
    )
      continue;
    if (
      entry.events.some(
        ({ facts }) =>
          facts.type === "exec_command_begin" ||
          (facts.itemType ?? facts.type).toLowerCase() === "commandexecution",
      )
    )
      entry.status = "轮次已中断，命令结束未记录";
  }
}
function mergeableRuns(delegations: Delegation[]) {
  const runs = new Map<string, Delegation>();
  for (const run of delegations) {
    if (!run.scope.parentTurnId || run.scope.split) continue;
    if (!run.events.every((event) => event.turnId === run.scope.parentTurnId))
      continue;
    const first = run.events[0];
    const end = run.events.find((event) => event.phase === "end");
    if (first.phase === "begin" && end)
      end.relations.push({
        kind: "phase",
        targetId: first.id,
        label: "本次委派的开始",
      });
    for (const event of run.events) runs.set(event.id, run);
  }
  return runs;
}
function project(groups: TurnGroup[], warnings: string[]) {
  const buckets = groups.map((group) => activityGroups(group, warnings));
  const delegations = delegationRuns(
    buckets.flatMap((group, index) => (groups[index].isTurn ? group : [])),
  );
  const runs = mergeableRuns(delegations);
  const result = groups.map((group, index) =>
    projectTurn(group, buckets[index], runs),
  );
  return {
    groups: result,
    turns: result.filter((group) => group.isTurn),
    unassigned: result.filter((group) => !group.isTurn),
    delegations,
    warnings: [...new Set(warnings)],
  };
}

function scopedInput(input: EvidenceInput) {
  const sessionId =
    input.sessionId ?? input.entries[0]?.originalLocator?.sessionId;
  if (input.mode === "sqlite")
    return { ...input, sessionId, entries: [], rolloutComplete: true };
  if (input.mode === "jsonl")
    return {
      ...input,
      sessionId,
      sources: [],
      historyEntries: undefined,
      historyComplete: true,
    };
  return { ...input, sessionId };
}

/** 输入只读投影与快照标识。JSONL 保持物理顺序，SQLite 仅凭确定的身份参与关联。 */
export function buildTrajectory(input: EvidenceInput) {
  input = scopedInput(input);
  const warnings: string[] = [];
  if (!input.rolloutComplete || !input.historyComplete)
    warnings.push("当前仅关联已加载记录，加载更多后将继续补全轮次与因果关系。");
  const jsonl = jsonlEvents(input);
  const sqlite = sqliteEvents(input);
  const threads = distinct(
    [...jsonl, ...sqlite].map((event) => event.threadId),
  );
  const threadId = input.threadId ?? threads[0];
  if (threadId)
    for (const event of [...jsonl, ...sqlite]) event.threadId ??= threadId;
  const groups = groupEvents({ jsonl, sqlite, threadId }, warnings);
  const model = project(groups, warnings);
  if (input.mode !== "jsonl")
    model.warnings.push(...sourceWarnings(input.sources));
  if (!jsonl.length && input.mode !== "sqlite")
    model.warnings.push("暂无可用 JSONL 记录，按已知 SQLite 轮次展示。");
  return model;
}

export type Trajectory = ReturnType<typeof buildTrajectory>;

/** 在活动分组前裁剪证据，停止后追加的 JSONL 通知不得进入本次片段。 */
export function scopeTrajectory(model: Trajectory, scope: ChildRunScope) {
  const groups = matchingTurns(model.turns, scope).map((turn) => {
    const stop = turn.boundaries.find(
      (e) =>
        e.source === "jsonl" &&
        (e.boundary === "end" || e.boundary === "interrupt"),
    );
    const events = turn.events
      .filter((event) => {
        if (
          stop &&
          event.source === "jsonl" &&
          event.locator.position > stop.locator.position
        )
          return false;
        return !scope.split || (scope.from && withinWindow(event, scope));
      })
      .map((event) => ({ ...event, activityKey: undefined, relations: [] }));
    return { ...turn, events };
  });
  return project(
    groups.filter((group) => group.events.length),
    [],
  );
}
