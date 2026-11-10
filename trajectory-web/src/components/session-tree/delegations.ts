import { property } from "../../lib/json-fields.ts";
import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import type { SubagentDto } from "../../types/api.ts";
import type {
  EvidenceGroup,
  SessionEvidenceEvent,
} from "../session-evidence/index.ts";
import type { ChildTask, TaskTurn } from "./types.ts";

function activityLink(threadId: string): SubagentDto {
  return {
    threadId,
    available: false,
    agent: null,
    activityStatus: null,
    reason: "未发现关联子代理轨迹",
  };
}

function orderedActivities(events: SessionEvidenceEvent[]) {
  const ordinal = (event: SessionEvidenceEvent) =>
    property(event.entry.rawValue, "rollout_ordinal");
  if (
    events.every(
      (event) =>
        event.source === "sqlite" && typeof ordinal(event) === "number",
    )
  )
    return [...events].sort(
      (left, right) => Number(ordinal(left)) - Number(ordinal(right)),
    );
  if (events.every((event) => event.source === events[0]?.source))
    return [...events].sort(
      (left, right) => left.entry.lineNumber - right.entry.lineNumber,
    );
  if (events.every((event) => event.timestamp))
    return [...events].sort(
      (left, right) =>
        Date.parse(left.timestamp!) - Date.parse(right.timestamp!),
    );
  return events;
}

function commandTime(
  event: SessionEvidenceEvent,
  events: SessionEvidenceEvent[],
) {
  const callId = event.entry.subagentActivity?.id;
  const call = events.find(
    (candidate) =>
      candidate.entry.kind === "tool-call" &&
      property(property(candidate.entry.record, "payload"), "call_id") ===
        callId,
  );
  return call?.timestamp ?? event.timestamp;
}

function createRun(
  event: SessionEvidenceEvent,
  input: {
    link: SubagentDto;
    groups: readonly EvidenceGroup[];
    turns: TaskTurn[];
  },
): ChildTask {
  const group = input.groups.find((group) => group.events.includes(event));
  const node = input.turns
    .find((turn) => turn.id === group?.id)
    ?.nodes.find((node) => node.events.includes(event));
  return {
    id: event.id,
    link: input.link,
    label: input.link.available
      ? sessionDisplayTitle(input.link)
      : (event.entry.subagentActivity?.agentPath ?? input.link.threadId),
    turnKey: group?.turnId ? group.id : null,
    nodeId: node?.id ?? null,
    events: [event],
    scope: initialScope(event, group),
  };
}

function initialScope(
  event: SessionEvidenceEvent,
  group: EvidenceGroup | undefined,
) {
  return {
    parentTurnId: group?.turnId ?? event.turnId,
    childTurnId: null,
    from: commandTime(event, group?.events ?? []),
    until: null,
    multiple: false,
    split: false,
    untilExclusive: false,
  };
}

function startRun(
  event: SessionEvidenceEvent,
  current: ChildTask | null,
  input: Parameters<typeof createRun>[1],
) {
  const run = createRun(event, input);
  if (!current) return run;
  current.scope.until = commandTime(
    event,
    input.groups.flatMap((group) => group.events),
  );
  current.scope.split = true;
  current.scope.untilExclusive = true;
  run.scope.split = true;
  return run;
}

/** Core 的完成活动 ID 为 subagent-completed-{child turn id}。 */
function finishRun(run: ChildTask, event: SessionEvidenceEvent) {
  const activity = event.entry.subagentActivity!;
  if (!run.events.includes(event)) run.events.push(event);
  run.scope.until = event.timestamp;
  if (
    activity.kind === "completed" &&
    activity.id?.startsWith("subagent-completed-")
  )
    run.scope.childTurnId =
      activity.id.slice("subagent-completed-".length) || null;
}

function threadRuns(
  events: SessionEvidenceEvent[],
  input: Parameters<typeof createRun>[1],
) {
  const runs: ChildTask[] = [];
  let current: ChildTask | null = null;
  for (const event of events) {
    const kind = event.entry.subagentActivity?.kind;
    if (kind === "started" || kind === "interacted") {
      current = startRun(event, current, input);
      runs.push(current);
    } else if (kind === "completed" || kind === "interrupted") {
      if (!current) {
        current = createRun(event, input);
        runs.push(current);
      }
      finishRun(current, event);
      current = null;
    }
  }
  for (const run of runs)
    run.scope.multiple =
      runs.filter(
        (candidate) => candidate.scope.parentTurnId === run.scope.parentTurnId,
      ).length > 1;
  return runs;
}

function unassignedRun(link: SubagentDto): ChildTask {
  return {
    id: `unassigned-${link.threadId}`,
    link,
    label: link.available ? sessionDisplayTitle(link) : link.threadId,
    turnKey: null,
    nodeId: null,
    events: [],
    scope: {
      parentTurnId: null,
      childTurnId: null,
      from: null,
      until: null,
      multiple: false,
      split: false,
      untilExclusive: false,
    },
  };
}

/** 每次启动或交互分别挂载，后续任务不会再汇入首次启动的分支。 */
export function buildChildRuns(
  groups: readonly EvidenceGroup[],
  links: readonly SubagentDto[],
  turns: TaskTurn[],
): ChildTask[] {
  const byThread = new Map(links.map((link) => [link.threadId, link]));
  const events = groups
    .flatMap((group) => group.events)
    .filter((event) => event.entry.subagentActivity?.agentThreadId);
  for (const event of events) {
    const threadId = event.entry.subagentActivity!.agentThreadId!;
    if (!byThread.has(threadId)) byThread.set(threadId, activityLink(threadId));
  }
  return [...byThread.values()].flatMap((link) => {
    const activities = events.filter(
      (event) => event.entry.subagentActivity?.agentThreadId === link.threadId,
    );
    return activities.length
      ? threadRuns(orderedActivities(activities), { link, groups, turns })
      : [unassignedRun(link)];
  });
}
