import { sessionDisplayTitle } from "../session-identity.ts";
import type { SubagentDto } from "../../types/api.ts";
import type { Delegation } from "../trajectory/index.ts";
import type { ChildTask, TaskNode, TaskTurn } from "./types.ts";

function unavailable(
  threadId: string,
  reason = "未发现关联子代理轨迹",
): SubagentDto {
  return {
    threadId,
    available: false,
    agent: null,
    activityStatus: null,
    reason,
  };
}

function registrations(links: readonly SubagentDto[]) {
  const byThread = new Map<string, SubagentDto>();
  for (const link of links) {
    const id = link.threadId;
    if (byThread.has(id))
      byThread.set(id, unavailable(id, "同一线程有多个候选会话，未自动关联"));
    else byThread.set(id, link);
  }
  return byThread;
}

function unassigned(link: SubagentDto): ChildTask {
  return {
    id: "unassigned-" + link.threadId,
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

type Anchor = { turn: TaskTurn; node: TaskNode };
function anchorIndex(turns: TaskTurn[]) {
  const anchors = new Map<string, Anchor>();
  for (const turn of turns)
    for (const node of turn.nodes)
      if (node.kind === "activity")
        node.events.forEach((e) => anchors.set(e.id, { turn, node }));
  return anchors;
}

function attach(
  run: Delegation,
  link: SubagentDto,
  anchor?: Anchor,
): ChildTask {
  const event = run.events[0];
  const child = {
    ...unassigned(link),
    id: event.id,
    events: run.events,
    scope: run.scope,
    label: link.available
      ? sessionDisplayTitle(link)
      : (event.facts.delegation?.agentPath ?? link.threadId),
    turnKey: anchor?.turn.turnId ? anchor.turn.id : null,
    nodeId: anchor?.node.id ?? null,
  };
  anchor?.node.children.push(child);
  return child;
}

// Offline equivalent of CodexAdapterV2.pendingSubagentTurns. Resolve the whole
// batch by native thread after registration, preserving each delegation's scope.
export function routeSubagents(
  turns: TaskTurn[],
  runs: Delegation[],
  links: readonly SubagentDto[],
) {
  const anchors = anchorIndex(turns);
  const byThread = registrations(links);
  const pendingSubagentTurns = new Map<string, Delegation[]>();
  for (const run of runs) {
    const pending = pendingSubagentTurns.get(run.threadId) ?? [];
    pending.push(run);
    pendingSubagentTurns.set(run.threadId, pending);
  }
  const children: ChildTask[] = [];
  for (const [id, pending] of pendingSubagentTurns) {
    const link = byThread.get(id) ?? unavailable(id);
    for (const run of pending)
      children.push(attach(run, link, anchors.get(run.events[0].id)));
    byThread.delete(id);
  }
  for (const link of byThread.values()) children.push(unassigned(link));
  return children;
}
