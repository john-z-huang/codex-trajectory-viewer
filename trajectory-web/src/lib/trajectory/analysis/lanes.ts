import type { Agent } from "../aggregate/agent-graph.ts";
import type { Segment } from "./segments.ts";
import { clip, contains, lengthMs, type Interval } from "./intervals.ts";

export interface Mark {
  item: Segment;
  track: number;
  at: number | null;
  span?: Interval;
  link?: string;
}
export interface Lane {
  agent: Agent;
  marks: Mark[];
}
function track(item: Segment) {
  if (!item.row.activity) return 0;
  if (item.row.activity.kind === "delegation") return 1;
  return ["tool", "hook", "file"].includes(item.row.activity.kind) ? 3 : 4;
}
function addMarks(lane: Lane, item: Segment) {
  const level = track(item);
  if (item.span) {
    lane.marks.push({ item, track: level, at: item.start, span: item.span });
    return;
  }
  const points = item.points.length ? item.points : [null];
  for (const at of points) lane.marks.push({ item, track: level, at });
}
// 在发起方只标明确的委派/返回时刻，不用重叠推演依赖。
function links(lane: Lane, item: Segment) {
  const phase = item.row.activity?.events[0].phase;
  if (phase === "begin")
    lane.marks.push({
      item,
      track: 2,
      at: item.start,
      link: "→ " + item.agent.label,
    });
  if (phase === "end" || item.result || item.end !== null)
    lane.marks.push({
      item,
      track: 2,
      at: item.end,
      link: "← " + item.agent.label,
    });
}
export function buildLanes(agents: Agent[], items: Segment[]) {
  const lanes = new Map<string, Lane>();
  for (const agent of agents) lanes.set(agent.threadId, { agent, marks: [] });
  for (const item of items) {
    const owner = lanes.get(item.agent.threadId);
    if (owner) addMarks(owner, item);
    const issuer = lanes.get(item.row.agent.threadId);
    if (item.replyTo) {
      lanes.get(item.replyTo.threadId)?.marks.push({
        item,
        track: 2,
        at: item.start,
        link: "← " + item.agent.label,
      });
    }
    if (item.target && issuer) links(issuer, item);
  }
  return [...lanes.values()];
}
export interface Cluster {
  left: number;
  right: number;
  track: number;
  marks: Mark[];
}
function placement(mark: Mark, window: Interval) {
  if (mark.at === null) return;
  const span = mark.span && clip(mark.span, window);
  if (!span && !contains(window, mark.at)) return;
  const ratio = (t: number) => ((t - window.start) / lengthMs(window)) * 100;
  return {
    left: ratio(span?.start ?? mark.at),
    right: ratio(span?.end ?? mark.at),
    track: mark.track,
    marks: [mark],
  };
}
export function visibleMarks(lane: Lane, window: Interval | null) {
  const unknown: Mark[] = [];
  const visible: Cluster[] = [];
  for (const mark of lane.marks) {
    if (mark.at === null) unknown.push(mark);
    const cell = window && placement(mark, window);
    if (cell) visible.push(cell);
  }
  const clusters: Cluster[] = [];
  visible.sort((a, b) => a.track - b.track || a.left - b.left);
  for (const cell of visible) {
    const prev = clusters.at(-1);
    if (
      prev &&
      prev.track === cell.track &&
      cell.left < Math.max(prev.right, prev.left + 2.5)
    ) {
      prev.marks.push(cell.marks[0]);
      // 重叠组只在首个时刻显示数量，不将其绘制为一段连续执行。
      prev.right = prev.left;
    } else clusters.push(cell);
  }
  return { clusters, unknown };
}
export function viewport(domain: Interval, center: number, width: number) {
  const size = Math.max(1, Math.min(lengthMs(domain), Math.round(width)));
  const start = Math.max(
    domain.start,
    Math.min(domain.end - size, Math.round(center - size / 2)),
  );
  return { start, end: start + size };
}
