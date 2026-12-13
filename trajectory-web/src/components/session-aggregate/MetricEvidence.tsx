import { useMemo, useState } from "react";
import type { Metrics } from "../../lib/trajectory/analysis/metrics.ts";
import {
  eventsOf,
  type Segment,
} from "../../lib/trajectory/analysis/segments.ts";
import type { AggregateRow } from "../../lib/trajectory/aggregate/model.ts";
import { duration, type Analysis } from "./analysis.ts";
import { clip, lengthMs } from "../../lib/trajectory/analysis/intervals.ts";
import type { Contribution } from "../../lib/trajectory/analysis/token-index.ts";
import type { CardActions } from "./AggregateCard.tsx";
import { eventKind, kinds } from "./filters.ts";

export function activityName(item: Segment) {
  const { row, tool } = item;
  if (!row.activity) return row.turn.title;
  const delegation = row.activity.events[0].facts.delegation;
  return delegation?.label ?? tool ?? kinds[eventKind(row.activity)];
}
function origin(row: AggregateRow) {
  const labels = new Set(
    eventsOf(row).map((e) =>
      [
        e.source.toUpperCase(),
        e.locator.table,
        "#" + e.locator.position,
        "版本",
        e.locator.revision ?? "未知",
      ]
        .filter(Boolean)
        .join(" "),
    ),
  );
  return [...labels].join(" · ") || "无轮次边界";
}
function tokenNote(value: Contribution, selected: boolean) {
  if (!selected) return "差分基线 · 不计入本组";
  if (value.warning) return value.warning;
  if (value.duplicate) return "重复记录 · 不计入";
  if (!value.sample) return "线程累计快照 · 不计入";
  const method = value.basis ? "核实差值" : "独立响应";
  return method + " · 总量 " + (value.sample.total ?? "未知");
}
function timingNote(item: Segment, range: Analysis["scope"]["range"]) {
  if (item.uncertain) return "身份或轮次不明 · 不计入";
  if (item.conflict) return "时间冲突 · 不计时";
  if (item.row.crossesRoots && !item.span) return "跨根轮次 · 不分摊耗时";
  if (!item.span) return "无完整区间 · 不计时";
  const sample = clip(item.span, range);
  if (!sample) return "不在选区";
  const note =
    item.wait && !item.row.activity?.executionEnded ? "仅等待" : "有效区间";
  return note + " · " + duration(lengthMs(sample));
}
function EvidenceLink({
  item,
  jump,
  note,
}: {
  item: Segment;
  jump: CardActions["jump"];
  note: string;
}) {
  const { row, result } = item;
  return (
    <li>
      <button type="button" onClick={() => jump(row.id)}>
        {row.agent.label} · {activityName(item)} · {item.status}
      </button>{" "}
      {note} · {origin(row)}
      {result && (
        <button type="button" onClick={() => jump(result.id)}>
          结果 · {origin(result)}
        </button>
      )}
    </li>
  );
}
export function Pages<T>({
  items,
  render,
}: {
  items: T[];
  render: (item: T) => React.ReactNode;
}) {
  const [offset, set] = useState(0);
  const start = offset < items.length ? offset : 0;
  const size = 8;
  return (
    <>
      <ul className="metric-pages">
        {items.slice(start, start + size).map(render)}
      </ul>
      {items.length > size && (
        <div>
          <button
            type="button"
            disabled={!start}
            onClick={() => set(start - size)}
          >
            上一页
          </button>{" "}
          {start + 1}–{Math.min(start + size, items.length)} / {items.length}{" "}
          <button
            type="button"
            disabled={start + size >= items.length}
            onClick={() => set(start + size)}
          >
            下一页
          </button>
        </div>
      )}
    </>
  );
}
interface Props {
  analysis: Analysis;
  totals: Metrics;
  items: Segment[];
  jump: CardActions["jump"];
}
function useEvidenceGroups({ analysis, totals, items }: Props) {
  const selected = useMemo(() => new Set(items.map((i) => i.row.id)), [items]);
  const tokenRows = useMemo(
    () =>
      totals.tokens.evidenceIds.flatMap((id) => analysis.byId.get(id) ?? []),
    [totals, analysis.byId],
  );
  function note(item: Segment) {
    const token = analysis.tokens.get(item.row.id);
    return token
      ? tokenNote(token, selected.has(item.row.id))
      : timingNote(item, analysis.scope.range);
  }
  const groups: Record<string, Segment[]> = {
    全部: items,
    轮次: totals.refs.turns,
    委派: totals.refs.runs,
    执行: totals.refs.execution,
    并行: totals.refs.children,
    工具: totals.refs.tools,
    等待: totals.refs.waits,
    Token: tokenRows,
  };
  return { groups, note };
}
export function MetricEvidence(props: Props) {
  const [key, set] = useState("全部");
  const { groups, note } = useEvidenceGroups(props);
  return (
    <section className="metric-evidence">
      <label>
        核对统计依据{" "}
        <select value={key} onChange={(e) => set(e.target.value)}>
          {Object.entries(groups).map(([label, rows]) => (
            <option key={label} value={label}>
              {label} · {rows.length}
            </option>
          ))}
        </select>
      </label>{" "}
      · 包含未计时样本，点击定位证据。跨筛选定位会清除不适用的筛选。
      <Pages
        key={key}
        items={groups[key]}
        render={(item) => (
          <EvidenceLink
            key={item.row.id}
            item={item}
            jump={props.jump}
            note={note(item)}
          />
        )}
      />
    </section>
  );
}
