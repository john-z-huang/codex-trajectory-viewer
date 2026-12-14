import { useEffect } from "react";
import type {
  TaskNode,
  TaskTreeModel,
  TaskTurn,
  TreeSessionProps,
} from "./types.ts";

function initialNode(nodes: TaskNode[]) {
  return (
    nodes.find((node) => node.kind === "request") ??
    nodes.find((node) => node.kind !== "context") ??
    nodes[0]
  );
}

function allTurns(tree: TaskTreeModel) {
  return [...tree.turns, ...tree.rolledBack, ...tree.supplemental];
}

function selectionNode(tree: TaskTreeModel, session: TreeSessionProps) {
  const selected = session.selection;
  if (selected && selected.instanceId !== session.instanceId) return undefined;
  if (!selected && session.ancestors.length > 1) return undefined;
  const turns = selected ? allTurns(tree) : tree.turns;
  const nodes = [
    ...turns.flatMap((turn) => turn.nodes),
    ...tree.context,
    ...turns.flatMap((turn) => (turn.boundary ? [turn.boundary] : [])),
  ];
  return (
    nodes.find((node) => node.id === selected?.node.id) ??
    nodes.find((node) =>
      node.events.some((e) => e.id === selected?.node.events[0]?.id),
    ) ??
    initialNode(nodes)
  );
}

function turnPath(turn: TaskTurn | undefined, tree: TaskTreeModel) {
  if (!turn) return ["会话上下文与未归属记录"];
  const labels = [];
  if (tree.rolledBack.includes(turn)) labels.push("已回退的轮次");
  if (tree.supplemental.includes(turn))
    labels.push("SQLite 补充轮次 · 当前分支未确认");
  if (turn.runId) labels.push("任务 " + turn.runId);
  if (turn.attemptId) labels.push("尝试 " + turn.attemptId);
  return [...labels, turn.title];
}

/** 分页补全或分支重新挂载后，更新证据快照与路径，不改变所选会话。 */
export function useTreeSelection(
  tree: TaskTreeModel,
  session: TreeSessionProps,
) {
  const title = session.detail.title || session.detail.preview;
  const revision = session.rollout?.revision;
  const pathKey = JSON.stringify(session.path);
  useEffect(() => {
    const node = selectionNode(tree, session);
    if (!node) {
      if (session.selection?.instanceId === session.instanceId)
        session.onSelect(null);
      return;
    }
    const turn = allTurns(tree).find(
      (turn) => turn.nodes.includes(node) || turn.boundary === node,
    );
    const path = [...session.path, ...turnPath(turn, tree), node.title];
    const selected = session.selection;
    if (
      node !== selected?.node ||
      JSON.stringify(path) !== JSON.stringify(selected?.path)
    )
      session.onSelect({
        node,
        sessionId: session.detail.id,
        instanceId: session.instanceId,
        sessionTitle: title,
        revision,
        path,
      });
  }, [
    tree,
    session.selection,
    session.detail.id,
    session.instanceId,
    session.onSelect,
    pathKey,
    title,
    revision,
  ]);
}
