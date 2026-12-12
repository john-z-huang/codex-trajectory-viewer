import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import type { SubagentDto } from "../../types/api.ts";
import type {
  LogicalTurn,
  Trajectory,
  Delegation,
} from "../../lib/trajectory/index.ts";
import { taskNode, boundaryNode } from "./nodes.ts";
import type { TaskTreeModel, ChildTask, TaskTurn } from "./types.ts";

type Anchor = Pick<ChildTask, "turnKey" | "nodeId">;
function anchors(turns: TaskTurn[]) {
  const locations = new Map<string, Anchor>();
  for (const turn of turns)
    for (const node of turn.nodes.filter((node) => node.kind === "activity"))
      for (const event of node.events)
        locations.set(event.id, {
          turnKey: turn.turnId ? turn.id : null,
          nodeId: node.id,
        });
  return locations;
}
function childTask(
  link: SubagentDto,
  locations: Map<string, Anchor>,
  run: Delegation,
): ChildTask {
  const event = run.events[0];
  const location = locations.get(event.id);
  return {
    id: event.id,
    link,
    label: link.available
      ? sessionDisplayTitle(link)
      : (event.facts.delegation?.agentPath ?? link.threadId),
    turnKey: location?.turnKey ?? null,
    nodeId: location?.nodeId ?? null,
    events: run.events,
    scope: run.scope,
  };
}
function unassigned(link: SubagentDto): ChildTask {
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
function children(
  runs: Delegation[],
  links: readonly SubagentDto[],
  turns: TaskTurn[],
) {
  const byThread = new Map(links.map((link) => [link.threadId, link]));
  const locations = anchors(turns);
  const assigned = new Set<string>();
  const tasks = runs.map((run) => {
    assigned.add(run.threadId);
    return childTask(
      byThread.get(run.threadId) ?? {
        threadId: run.threadId,
        available: false,
        agent: null,
        activityStatus: null,
        reason: "未发现关联子代理轨迹",
      },
      locations,
      run,
    );
  });
  for (const link of links)
    if (!assigned.has(link.threadId)) tasks.push(unassigned(link));
  return tasks;
}

export function buildTaskTree(
  model: Trajectory,
  links: readonly SubagentDto[] = [],
): TaskTreeModel {
  const turns = model.turns.map((group: LogicalTurn) => ({
    id: group.id,
    turnId: group.turnId,
    title: group.title,
    status: group.status,
    rootTurnId: group.rootTurnId,
    parentTurnId: group.parentTurnId,
    model: group,
    boundary: boundaryNode(group),
    nodes: group.activities.map(taskNode),
  }));
  return {
    turns,
    context: model.unassigned.flatMap((group) =>
      group.activities.map(taskNode),
    ),
    children: children(model.delegations, links, turns),
  };
}
