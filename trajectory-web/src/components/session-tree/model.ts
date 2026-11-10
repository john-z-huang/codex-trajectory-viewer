import type { SubagentDto } from "../../types/api.ts";
import type { EvidenceGroup } from "../session-evidence/index.ts";
import { turnNodes, turnStatus } from "./nodes.ts";
import { buildChildRuns } from "./delegations.ts";
import { turnLineage } from "./execution-scope.ts";
import type { TaskTreeModel } from "./types.ts";

/** 只通过已记录的轮次和子代理标识关联任务，不以时间接近或路径相似推断父子。 */
export function buildTaskTree(
  groups: readonly EvidenceGroup[],
  links: readonly SubagentDto[] = [],
): TaskTreeModel {
  const turns = groups
    .filter((group) => group.id.startsWith("turn-"))
    .map((group) => ({
      id: group.id,
      turnId: group.turnId,
      title: group.title,
      status: turnStatus(group.events),
      rootTurnId: turnLineage(group.events, "root_turn_id"),
      parentTurnId: turnLineage(group.events, "parent_turn_id"),
      nodes: turnNodes(group.events, group.id),
    }));
  const context = groups
    .filter((group) => !group.id.startsWith("turn-"))
    .flatMap((group) => turnNodes(group.events, group.id));
  return { turns, context, children: buildChildRuns(groups, links, turns) };
}
