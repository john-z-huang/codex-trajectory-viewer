import { useEffect } from "react";
import type { TaskNode, TaskTreeModel, TreeSessionProps } from "./types.ts";

function initialNode(nodes: TaskNode[]) {
  return (
    nodes.find((node) => node.kind === "request") ??
    nodes.find((node) => node.kind !== "context") ??
    nodes[0]
  );
}

function selectionNode(tree: TaskTreeModel, session: TreeSessionProps) {
  const selected = session.selection;
  if (selected && selected.instanceId !== session.instanceId) return undefined;
  if (!selected && session.ancestors.length > 1) return undefined;
  const nodes = [
    ...tree.turns.flatMap((turn) => turn.nodes),
    ...tree.context,
    ...tree.turns.flatMap((turn) => (turn.boundary ? [turn.boundary] : [])),
  ];
  return (
    nodes.find((node) => node.id === selected?.node.id) ?? initialNode(nodes)
  );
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
    const turn = tree.turns.find(
      (turn) => turn.nodes.includes(node) || turn.boundary === node,
    );
    const path = [
      ...session.path,
      turn?.title ?? "会话上下文与未归属记录",
      node.title,
    ];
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
