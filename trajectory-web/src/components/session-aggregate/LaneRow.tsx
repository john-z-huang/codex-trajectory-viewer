import { useMemo } from "react";
import {
  visibleMarks,
  type Mark,
  type Cluster,
  type Lane,
} from "../../lib/trajectory/analysis/lanes.ts";
import type { Interval } from "../../lib/trajectory/analysis/intervals.ts";
import { activityName } from "./MetricEvidence.tsx";
import { instant } from "./analysis.ts";

interface Props {
  lane: Lane;
  window: Interval | null;
  selected: string;
  choose: (marks: Mark[]) => void;
}
function measured({ item }: Mark) {
  if (item.start === item.end) return "◆";
  return item.target ? "↘" : "";
}
function boundary(mark: Mark) {
  const { item, link } = mark;
  if (link) return link[0];
  if (item.replyTo) return "↖";
  if (item.conflict || item.uncertain) return "⚠";
  if (item.span) return measured(mark);
  if (item.start !== null) return "▷";
  if (item.end !== null) return "◁";
  return "◆";
}
export function markLabel(mark: Mark) {
  const { item, at, span } = mark;
  const from = at === null ? "无时间" : instant(at);
  const times = span ? from + " – " + instant(span.end) : from;
  const peer = item.target ?? item.replyTo;
  const owner = peer
    ? item.row.agent.label + " → " + peer.label
    : item.agent.label;
  return [owner, boundary(mark), activityName(item), item.status, times]
    .filter(Boolean)
    .join(" · ");
}
function category({ item }: Mark) {
  return item.wait ? "wait" : (item.row.activity?.kind ?? "turn");
}
function MarkButton({
  cluster,
  selected,
  choose,
}: Pick<Props, "choose" | "selected"> & { cluster: Cluster }) {
  const { marks, track, left, right } = cluster;
  const first = marks[0];
  const { item } = first;
  const multi = marks.length > 1;
  const active = marks.some((m) => m.item.row.id === selected);
  const label = multi
    ? "展开 " + marks.length + " 个邻近事件"
    : markLabel(first);
  const wide = right > left && !multi;
  const icon = multi ? String(marks.length) : boundary(first);
  return (
    <button
      type="button"
      className={
        "lane-mark" + (wide ? " span" : "") + (multi ? " cluster" : "")
      }
      aria-label={label}
      title={label}
      aria-pressed={active}
      data-kind={category(first)}
      data-status={item.status}
      style={{
        top: track * 21 + 3,
        left: left + "%",
        width: wide ? right - left + "%" : undefined,
      }}
      onClick={() => choose(marks)}
    >
      {icon}
      {wide && <span>{" " + activityName(item) + " · " + item.status}</span>}
    </button>
  );
}
export function LaneRow({ lane, window, selected, choose }: Props) {
  const { agent } = lane;
  const { clusters, unknown } = useMemo(
    () => visibleMarks(lane, window),
    [lane, window],
  );
  return (
    <div
      className="lane-row"
      data-thread={agent.threadId}
      data-depth={agent.depth}
    >
      <div
        className="lane-name"
        title={agent.label + " · " + agent.threadId}
        style={{ paddingLeft: 8 + Math.min(agent.depth, 5) * 8 }}
      >
        <strong>
          {agent.depth > 0 && "↳ "}
          {agent.label}
        </strong>
        <small>
          {agent.depth === 0 ? "Root" : "L" + agent.depth} · {agent.threadId}
        </small>
        {!!unknown.length && (
          <button type="button" onClick={() => choose(unknown)}>
            无时间 · {unknown.length}
          </button>
        )}
      </div>
      <div className="lane-track">
        {clusters.map((c) => (
          <MarkButton
            key={c.track + ":" + c.left}
            cluster={c}
            selected={selected}
            choose={choose}
          />
        ))}
        {!lane.marks.length && <span>{agent.reason ?? "当前无活动"}</span>}
      </div>
    </div>
  );
}
