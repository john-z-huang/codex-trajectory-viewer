import type {
  EvidenceEvent,
  LogicalTurn,
  LogicalActivity,
  Trajectory,
} from "../../lib/trajectory/index.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";

export interface LogicalRow {
  turn?: LogicalTurn;
  activity?: LogicalActivity;
}
function currentEvent(events: EvidenceEvent[], visible: Set<number>) {
  return events.find(
    (e) =>
      (e.source === "jsonl" || e.locator.table === "thread_items") &&
      visible.has(e.locator.position),
  );
}

/** 过滤只决定哪些卡片可见，关联和正文始终来自过滤前的证据。 */
export function logicalRows(
  trajectory: Trajectory,
  visibleEntries: TimelineDisplayFields[],
) {
  const visible = new Set(visibleEntries.map((e) => e.lineNumber));
  const rows = new Map<number, LogicalRow>();
  const entries: TimelineDisplayFields[] = [];
  for (const group of trajectory.groups) {
    let first: number | undefined;
    for (const activity of group.activities) {
      const event = currentEvent(activity.events, visible);
      if (!event) continue;
      const entry = { ...activity.display, lineNumber: event.locator.position };
      rows.set(entry.lineNumber, { activity });
      entries.push(entry);
      if (first === undefined || entry.lineNumber < first)
        first = entry.lineNumber;
    }
    if (first === undefined) addBoundary(group);
    else rows.get(first)!.turn = group;
  }
  function addBoundary(turn: LogicalTurn) {
    const boundary = currentEvent(turn.boundaries, visible);
    if (!boundary) return;
    rows.set(boundary.locator.position, { turn });
    entries.push(boundary.entry);
  }
  return { entries: entries.sort((a, b) => a.lineNumber - b.lineNumber), rows };
}
