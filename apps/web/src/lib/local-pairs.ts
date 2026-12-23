import type { Activity, HistoryTurn, LocalRecord } from "../types/api.ts";
import { payload, stringValue } from "./local-presentation.ts";
import { property } from "./json-fields.ts";

const tools = new Map([
  ["function_call_output", "function_call"],
  ["custom_tool_call_output", "custom_tool_call"],
  ["tool_search_output", "tool_search_call"],
]);
const starts = new Set(tools.values());
function phase(event: string) {
  const request = tools.get(event);
  if (request) return { family: request, start: false };
  if (starts.has(event)) return { family: event, start: true };
  if (event === "turn_aborted") return { family: "task", start: false };
  const match =
    /^(.+)_(begin|start|started|end|ended|complete|completed|failed|aborted)$/.exec(
      event,
    );
  if (match)
    return {
      family: match[1],
      start: ["begin", "start", "started"].includes(match[2]),
    };
}
function identity(row: LocalRecord, family: string) {
  const p = payload(row);
  if (family === "task" || family === "turn") return row.turnId;
  return [
    p.call_id,
    p.callId,
    p.item_id,
    p.itemId,
    property(p.item, "id"),
    p.request_id,
    p.hook_run_id,
    p.id,
  ]
    .map(stringValue)
    .find(Boolean);
}
function isLocal(row: Activity): row is LocalRecord {
  return row.type === "localHistory" && typeof row.event === "string";
}
function groupRecords(rows: LocalRecord[]) {
  const groups = new Map<
    string,
    { start: LocalRecord[]; end: LocalRecord[] }
  >();
  for (const row of rows) {
    const part = phase(row.event);
    if (!part) continue;
    const id = identity(row, part.family);
    if (!id) continue;
    const key = JSON.stringify([
      row.threadId,
      row.turnId,
      row.recordType,
      part.family,
      id,
    ]);
    const group = groups.get(key) ?? { start: [], end: [] };
    group[part.start ? "start" : "end"].push(row);
    groups.set(key, group);
  }
  return groups.values();
}
export function pairRecords(rows: LocalRecord[]) {
  const pairs = new Map<LocalRecord, LocalRecord>();
  const ends = new Set<LocalRecord>();
  for (const { start, end } of groupRecords(rows)) {
    if (
      start.length !== 1 ||
      end.length !== 1 ||
      start[0].sequence >= end[0].sequence
    )
      continue;
    pairs.set(start[0], end[0]);
    ends.add(end[0]);
  }
  return function project<T extends Activity>(items: T[]): T[] {
    return items
      .filter((i) => !isLocal(i) || !ends.has(i))
      .map((i) => {
        const finish = isLocal(i) && pairs.get(i);
        return finish ? { ...i, localEnd: finish } : i;
      });
  };
}
export function pairedTurn(turn: HistoryTurn): HistoryTurn {
  const attached = Object.entries(turn.matchedRecords ?? {});
  const local = turn.items.filter(isLocal);
  if (!local.length && !attached.length) return turn;
  const project = pairRecords([
    ...local,
    ...attached.flatMap(([, rows]) => rows),
  ]);
  return {
    ...turn,
    items: project(turn.items),
    matchedRecords: Object.fromEntries(
      attached.map(([id, rows]) => [id, project(rows)]),
    ),
  };
}
