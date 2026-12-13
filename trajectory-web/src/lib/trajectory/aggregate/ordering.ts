import type { AggregateRow } from "./relations.ts";

interface Node {
  row: AggregateRow;
  time: number;
  priority: number;
  pending: number;
  next: Set<Node>;
  index: number;
}
function before(first: Node | undefined, then: Node) {
  if (!first || first === then || first.next.has(then)) return;
  first.next.add(then);
  then.pending++;
  if (first.time !== Infinity && first.time > then.time)
    then.row.timeConflict = true;
}

function graph(rows: AggregateRow[]) {
  const nodes = new Map<string, Node>();
  const previous = new Map<string, Node>();
  const lastTimed = new Map<string, number>();
  rows.forEach((row, index) => {
    const node: Node = {
      row,
      index,
      time: row.time ? Date.parse(row.time) : Infinity,
      priority: Infinity,
      pending: 0,
      next: new Set(),
    };
    const thread = row.agent.threadId;
    if (Number.isFinite(node.time)) {
      if (node.time < (lastTimed.get(thread) ?? -Infinity))
        row.timeConflict = true;
      lastTimed.set(thread, node.time);
    }
    before(previous.get(thread), node);
    previous.set(thread, node);
    nodes.set(row.id, node);
  });
  for (const node of nodes.values()) {
    const anchor = nodes.get(node.row.delegationId ?? "");
    if (!anchor) continue;
    // A completion without a start is evidence of return, not a start signal.
    if (anchor.row.activity?.events[0].phase === "end") before(node, anchor);
    else before(anchor, node);
  }
  prioritize(nodes);
  return nodes;
}

// 无时间的轮次标题和前置记录随同线程下一条有时间的记录参与排队。
// 仅影响就绪队列，保留原有时间字段和局部顺序。
function prioritize(nodes: Map<string, Node>) {
  const nextTime = new Map<string, number>();
  for (const node of [...nodes.values()].reverse()) {
    const thread = node.row.agent.threadId;
    if (Number.isFinite(node.time)) nextTime.set(thread, node.time);
    node.priority = nextTime.get(thread) ?? Infinity;
  }
}
function compare(a: Node, b: Node) {
  return a.priority - b.priority || a.index - b.index;
}
function insert(ready: Node[], node: Node) {
  let i = ready.length;
  while (i && compare(node, ready[i - 1]) > 0) i--;
  ready.splice(i, 0, node);
}
// Only the first eligible row per thread competes on time. A later timestamp
// cannot move a command after the work it initiated or reorder the source.
export function orderedRows(rows: AggregateRow[], warnings: Set<string>) {
  const nodes = graph(rows);
  const ready = [...nodes.values()]
    .filter((node) => !node.pending)
    .sort((a, b) => compare(b, a));
  const result: AggregateRow[] = [];
  while (ready.length) {
    const node = ready.pop()!;
    result.push(node.row);
    nodes.delete(node.row.id);
    for (const next of node.next) if (--next.pending === 0) insert(ready, next);
  }
  if (nodes.size) {
    warnings.add("局部顺序与委派关系成环，剩余记录按来源顺序保留。");
    for (const node of nodes.values()) result.push(node.row);
  }
  return result;
}
