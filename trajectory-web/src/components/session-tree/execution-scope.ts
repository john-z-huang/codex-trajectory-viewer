import {
  scopeTrajectory,
  type ChildRunScope,
  type Trajectory,
} from "../../lib/trajectory/index.ts";
import { buildTaskTree } from "./model.ts";
import type { SubagentDto } from "../../types/api.ts";

export function scopeTaskTree(
  model: Trajectory,
  scope: ChildRunScope,
  links: readonly SubagentDto[] = [],
) {
  const scoped = scopeTrajectory(model, scope);
  const tree = buildTaskTree(scoped, links);
  return {
    ...tree,
    children: tree.children.filter((child) => child.nodeId),
    notice: tree.turns.length
      ? "仅展示本次父代理命令对应的执行片段；其它轮次保留在各自的委派位置。"
      : "尚未找到可明确关联本次命令的子代理轮次。可继续加载记录；不会展示该子代理的其它会话内容。",
  };
}
