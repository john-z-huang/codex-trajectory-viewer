import type { SubagentDto } from "../../types/api.ts";
import {
  scopeTrajectory,
  type ChildRunScope,
  type Trajectory,
} from "../trajectory/index.ts";
import { projectTurn } from "./execution.ts";
import { routeSubagents } from "./delegations.ts";
import { effectiveHistory, executionRuns } from "./runs.ts";
import { assignTurnUsage } from "./usage.ts";
import type { TaskTreeModel } from "./types.ts";

export function buildTaskTree(
  model: Trajectory,
  links: readonly SubagentDto[] = [],
  options: { inherited?: boolean; hasHistoryBase?: boolean } = {},
): TaskTreeModel {
  const all = model.turns.map(projectTurn);
  const warnings = [...model.warnings];
  const { turns: active, rolledBack } = effectiveHistory(model, all, warnings);
  // SQLite is keyed by logical thread and can cover older physical files.
  // Only a JSONL turn in this file can put those rows on the current branch.
  const supplemental =
    options.hasHistoryBase || rolledBack.length
      ? active.filter((t) => !t.model.events.some((e) => e.source === "jsonl"))
      : [];
  const detached = new Set(supplemental);
  const turns = detached.size ? active.filter((t) => !detached.has(t)) : active;
  const children = routeSubagents(all, model.delegations, links);
  assignTurnUsage(model, all, !!options.inherited);
  return {
    turns,
    rolledBack,
    supplemental,
    children,
    warnings,
    runs: executionRuns(turns),
    context: model.unassigned.flatMap((group) => projectTurn(group).nodes),
  };
}

export function scopeTaskTree(
  model: Trajectory,
  scope: ChildRunScope,
  links: readonly SubagentDto[] = [],
) {
  const scoped = scopeTrajectory(model, scope);
  const tree = buildTaskTree(scoped, links, { inherited: true });
  return {
    ...tree,
    warnings: [...new Set([...model.warnings, ...tree.warnings])],
    children: tree.children.filter((child) => child.nodeId),
    notice: tree.turns.length
      ? "仅展示本次父代理命令对应的执行片段，其它轮次保留在各自的委派位置。"
      : "尚未找到可明确关联本次命令的子代理轮次。可继续加载记录。",
  };
}
