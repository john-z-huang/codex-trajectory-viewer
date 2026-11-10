import type { SessionEvidenceEvent } from "../session-evidence/index.ts";
import type { TaskNode } from "./types.ts";
import { completionLinks, isCompletionEvent } from "./completion-links.ts";

function toolEdges(events: SessionEvidenceEvent[]) {
  const edges = new Map(events.map((event) => [event.id, new Set<string>()]));
  for (const event of events) {
    for (const relation of event.relations) {
      const recognized =
        relation.label.startsWith("工具调用") ||
        relation.label.startsWith("同一条目");
      if (!recognized || !edges.has(relation.targetId)) continue;
      edges.get(event.id)!.add(relation.targetId);
      edges.get(relation.targetId)!.add(event.id);
    }
  }
  for (const [left, right] of completionLinks(events)) {
    edges.get(left)!.add(right);
    edges.get(right)!.add(left);
  }
  return edges;
}

interface ToolContext {
  byId: Map<string, SessionEvidenceEvent>;
  edges: Map<string, Set<string>>;
  order: Map<string, number>;
  visited: Set<string>;
}
function toolComponent(seed: string, context: ToolContext) {
  const pending = [seed];
  const events: SessionEvidenceEvent[] = [];
  while (pending.length) {
    const id = pending.pop()!;
    if (context.visited.has(id)) continue;
    context.visited.add(id);
    events.push(context.byId.get(id)!);
    pending.push(...context.edges.get(id)!);
  }
  return events.sort(
    (left, right) => context.order.get(left.id)! - context.order.get(right.id)!,
  );
}

export function toolNode(events: SessionEvidenceEvent[], id: string): TaskNode {
  const call = events.find((event) => event.entry.kind === "tool-call");
  const result = events.find((event) => event.entry.kind === "tool-result");
  const preview =
    call && result ? "调用 → 结果已返回" : "工具活动 · 选择查看完整证据";
  return {
    id: `${id}-${events[0].id}`,
    kind: "tool",
    title: String((call ?? events[0]).entry.title),
    preview: events.some(isCompletionEvent) ? `${preview} · 已完成` : preview,
    events,
  };
}

/** 关联边只组合明确的调用结果和跨来源同一条目，保留连通分支中的每条证据。 */
export function evidenceGroups(
  events: SessionEvidenceEvent[],
): SessionEvidenceEvent[][] {
  const context = {
    byId: new Map(events.map((event) => [event.id, event])),
    edges: toolEdges(events),
    order: new Map(events.map((event, index) => [event.id, index])),
    visited: new Set<string>(),
  };
  return events.flatMap((event) =>
    context.visited.has(event.id) ? [] : [toolComponent(event.id, context)],
  );
}
