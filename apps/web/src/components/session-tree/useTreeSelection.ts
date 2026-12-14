import { useLayoutEffect, useRef } from "react";
import type { TaskTreeModel, TaskTurn, TreeSessionProps } from "./types.ts";

function allTurns(tree: TaskTreeModel) {
  return [...tree.turns, ...tree.rolledBack, ...tree.supplemental];
}

function selectionNode(tree: TaskTreeModel, session: TreeSessionProps) {
  const selected = session.selection;
  if (!selected || selected.instanceId !== session.instanceId) return;
  if (selected.supplementRevision !== session.detail.supplementRevision) return;
  if (
    selected.revision !== session.rollout?.revision &&
    selected.revision !== session.rollout?.continuation?.revision
  )
    return;
  const turns = allTurns(tree);
  const nodes = [
    ...turns.flatMap((turn) => turn.nodes),
    ...tree.context,
    ...turns.flatMap((turn) => (turn.boundary ? [turn.boundary] : [])),
  ];
  return (
    nodes.find((node) => node.id === selected.node.id) ??
    nodes.find((node) =>
      node.events.some((e) => e.id === selected.node.events[0]?.id),
    )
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

// 刷新可能移除整个子任务或继承片段。此时该实例没有下一次渲染来校验节点。
function useSelectionOwner({
  instanceId,
  selection,
  onSelect,
}: TreeSessionProps) {
  const owner = useRef<string | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      if (owner.current === instanceId) onSelect(null);
    },
    [instanceId, onSelect],
  );
  useLayoutEffect(() => {
    owner.current = selection?.instanceId;
  }, [selection]);
}

/** 分页补全后，更新证据快照与路径，不改变所选会话。 */
export function useTreeSelection(
  tree: TaskTreeModel,
  session: TreeSessionProps,
) {
  useSelectionOwner(session);
  const title = session.detail.title || session.detail.preview;
  const revision = session.rollout?.revision;
  const pathKey = JSON.stringify(session.path);
  useLayoutEffect(() => {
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
      selected.revision !== revision ||
      selected.sessionTitle !== title ||
      JSON.stringify(path) !== JSON.stringify(selected?.path)
    )
      session.onSelect({
        node,
        sessionId: session.detail.id,
        instanceId: session.instanceId,
        sessionTitle: title,
        revision,
        supplementRevision: session.detail.supplementRevision,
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
