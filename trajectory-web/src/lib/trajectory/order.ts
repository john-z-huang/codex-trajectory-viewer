import type { EvidenceEvent } from "./types.ts";

type Bucket = EvidenceEvent[];

function activityTime([first]: Bucket) {
  return first.facts.startedAt ?? first.timestamp;
}

// 只在两个共同活动之间按时间穿插 SQLite 独有活动。两个来源都保持原顺序，
// 时间不明或相同时保留 JSONL 优先，时间戳不参与身份判定。
function mergeInterval(jsonl: Bucket[], history: Bucket[]) {
  const merged: Bucket[] = [];
  let cursor = 0;
  for (const bucket of history) {
    const time = activityTime(bucket);
    while (cursor < jsonl.length) {
      const next = activityTime(jsonl[cursor]);
      if (time && next && time < next) break;
      merged.push(jsonl[cursor++]);
    }
    merged.push(bucket);
  }
  return merged.concat(jsonl.slice(cursor));
}

function anchors(jsonl: Bucket[]) {
  const positions = new Map<string, number>();
  jsonl.forEach((bucket, index) => {
    for (const event of bucket) positions.set(event.id, index);
  });
  return positions;
}

function anchorIndex(event: EvidenceEvent, positions: Map<string, number>) {
  const cause = event.relations.find((r) => r.kind === "cause");
  return positions.get(cause?.targetId ?? event.id);
}

// 同一活动的 SQLite 表示和有明确调用的委派都能限定插入区间。
function interleave(
  events: EvidenceEvent[],
  jsonl: Bucket[],
  history: Map<string, Bucket>,
) {
  const positions = anchors(jsonl);
  const result: Bucket[] = [];
  let pending: Bucket[] = [];
  let cursor = 0;
  for (const event of events) {
    if (event.source !== "sqlite") continue;
    const index = anchorIndex(event, positions);
    if (index !== undefined && index >= cursor) {
      result.push(
        ...mergeInterval(jsonl.slice(cursor, index), pending),
        jsonl[index],
      );
      pending = [];
      cursor = index + 1;
    }
    const bucket = history.get(event.id);
    if (bucket) (index === undefined ? pending : result).push(bucket);
  }
  return result.concat(mergeInterval(jsonl.slice(cursor), pending));
}

export function ordered(events: EvidenceEvent[], buckets: Bucket[]) {
  const order = new Map(events.map((event, index) => [event.id, index]));
  buckets.sort((a, b) => order.get(a[0].id)! - order.get(b[0].id)!);
  const jsonl = buckets.filter(([first]) => first.source === "jsonl");
  if (!jsonl.length || jsonl.length === buckets.length) return buckets;
  const history = new Map(
    buckets.slice(jsonl.length).map((bucket) => [bucket[0].id, bucket]),
  );
  return interleave(events, jsonl, history);
}
