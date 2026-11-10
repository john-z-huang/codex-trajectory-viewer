import type { EventEvidence, EvidenceEvent, EvidenceGroup } from "./types.ts";

function indexBy(events: EventEvidence[], field: "callId" | "itemId") {
  const index = new Map<string, EventEvidence[]>();
  for (const event of events) {
    const id = event[field];
    if (!id) continue;
    const key = `${event.source}:${id}`;
    const values = index.get(key) ?? [];
    values.push(event);
    index.set(key, values);
  }
  return index;
}
function toolRelations(events: EventEvidence[], warnings: string[]) {
  const calls = indexBy(
    events.filter((event) => event.callRole === "call"),
    "callId",
  );
  for (const event of events) {
    if (event.callRole !== "result" || !event.callId) continue;
    const candidates = callCandidates(calls, event);
    if (candidates.length === 1) {
      event.relations.push({
        targetId: candidates[0].id,
        label: `工具调用（call_id: ${event.callId}）`,
      });
    } else {
      warnings.push(
        candidates.length
          ? `call_id ${event.callId} 对应多个调用，未建立因果连线。`
          : `call_id ${event.callId} 的调用尚未找到。`,
      );
    }
  }
}
function compatibleTurns(left: EvidenceEvent, right: EvidenceEvent): boolean {
  return !left.turnId || !right.turnId || left.turnId === right.turnId;
}
function callCandidates(
  index: Map<string, EventEvidence[]>,
  event: EventEvidence,
) {
  const own = (index.get(`${event.source}:${event.callId}`) ?? []).filter(
    (call) => compatibleTurns(event, call),
  );
  if (own.length || !event.turnId) return own;
  const other = event.source === "jsonl" ? "sqlite" : "jsonl";
  return (index.get(`${other}:${event.callId}`) ?? []).filter(
    (call) => event.turnId === call.turnId,
  );
}
function itemRelations(events: EventEvidence[], warnings: string[]) {
  const index = indexBy(events, "itemId");
  for (const event of events) {
    if (event.source !== "sqlite" || !event.itemId) continue;
    const jsonl = index.get(`jsonl:${event.itemId}`) ?? [];
    const sqlite = index.get(`sqlite:${event.itemId}`) ?? [];
    const sameTurn = jsonl.length === 1 && compatibleTurns(event, jsonl[0]);
    if (sameTurn && sqlite.length === 1) {
      event.relations.push({
        targetId: jsonl[0].id,
        label: `同一条目（item_id: ${event.itemId}）`,
      });
    } else if (jsonl.length) {
      warnings.push(`item_id ${event.itemId} 不唯一，保留独立记录。`);
    }
  }
}
export function relateEvents(events: EventEvidence[], warnings: string[]) {
  toolRelations(events, warnings);
  itemRelations(events, warnings);
}
function chronological(events: EvidenceEvent[]) {
  // 无有效时间的记录留在其原始位置；只排序有明确时间的槽位。
  const dated = events
    .filter((event) => event.timestamp !== null)
    .sort(
      (left, right) =>
        Date.parse(left.timestamp!) - Date.parse(right.timestamp!),
    );
  let next = 0;
  return events.map((event) =>
    event.timestamp === null ? event : dated[next++],
  );
}
export function orderGroup(group: EvidenceGroup): void {
  const byId = new Map(group.events.map((event) => [event.id, event]));
  const ordered: EvidenceEvent[] = [];
  const visited = new Set<string>();
  for (const event of chronological(group.events)) {
    for (const relation of event.relations) {
      if (!relation.label.startsWith("工具调用")) continue;
      const call = byId.get(relation.targetId);
      if (call && !visited.has(call.id)) {
        ordered.push(call);
        visited.add(call.id);
      }
    }
    if (!visited.has(event.id)) {
      ordered.push(event);
      visited.add(event.id);
    }
  }
  group.events = ordered;
}
