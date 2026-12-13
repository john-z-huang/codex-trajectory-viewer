import { useMemo, useState } from "react";
import {
  metrics,
  breakdown,
  type Metrics,
  type Dimension,
  type Scope,
} from "../../lib/trajectory/analysis/metrics.ts";
import { lengthMs } from "../../lib/trajectory/analysis/intervals.ts";
import type { CardActions } from "./AggregateCard.tsx";
import { duration, instant, type Analysis } from "./analysis.ts";
import { groupLabel } from "./filters.ts";
import { MetricEvidence, Pages } from "./MetricEvidence.tsx";

interface Props {
  analysis: Analysis;
  actions: CardActions;
}
const number = (n: number | null) => n?.toLocaleString("zh-CN") ?? "未知";
function Highlights({ data }: { data: Metrics }) {
  const { observed, refs, toolTime, parallel } = data;
  const values = [
    ["代理", data.agents.total],
    ["轮次", refs.turns.length],
    ["委派", refs.runs.length],
    ["观察跨度", observed ? duration(lengthMs(observed)) : "未知"],
    ["子代理峰值", number(parallel.peak)],
    ["显式等待", duration(data.waits.threads)],
    ["工具调用", refs.tools.length],
    ["工具累计", duration(toolTime.sum)],
    ["Token 增量", number(data.tokens.total)],
  ];
  return (
    <dl className="analysis-numbers">
      {values.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
function statuses(counts: Metrics["turns"]) {
  return `完成 ${counts.completed} · 失败 ${counts.failed} · 中断 ${counts.interrupted} · 进行中 ${counts.running} · 未知 ${counts.unknown}`;
}
function coverage(measurement: Metrics["waits"]) {
  return `可测 ${measurement.samples} · 未计时 ${measurement.missing}`;
}
type Counts = Pick<
  Metrics["tokens"],
  "input" | "cachedInput" | "output" | "reasoning" | "total"
>;
function tokenFields(t: Counts) {
  return `输入 ${number(t.input)}（含缓存 ${number(t.cachedInput)}） · 输出 ${number(t.output)}（含推理 ${number(t.reasoning)}） · 总计 ${number(t.total)}`;
}
function TokenDetails({
  data,
  jump,
}: {
  data: Metrics["tokens"];
  jump: CardActions["jump"];
}) {
  return (
    <>
      <p>
        <strong>逻辑 Token 增量</strong> · {tokenFields(data)}
      </p>
      <p>
        确认 {data.samples}（差值核实 {data.inferred}） · 未知 {data.unknown} ·
        重复 {data.duplicates}。仅按有证据的用量记录归属，不能换算额度或成本。
      </p>
      {data.warnings.map((warning) => (
        <p className="warning" key={warning}>
          {warning}
        </p>
      ))}
      {!!data.snapshots.length && (
        <details>
          <summary>
            线程累计快照 · {data.snapshots.length} 条 ·
            仅展示所选记录中的最新值，不切片或叠加
          </summary>
          <Pages
            items={data.snapshots}
            render={(s) => (
              <li key={s.rowId}>
                <button type="button" onClick={() => jump(s.rowId)}>
                  {s.threadId} · {s.source}
                </button>{" "}
                {tokenFields(s)}
              </li>
            )}
          />
        </details>
      )}
    </>
  );
}
function Measures({ data }: { data: Metrics }) {
  const { agents, observed, toolTime, execution, parallel, waits } = data;
  return (
    <>
      <p>
        Root {agents.root} · 普通子代理 {agents.children} · Guardian{" "}
        {agents.guardians} · 其中缺记录 {agents.missing}
        。代理以已关联线程去重，身份及版本见「代理与来源」。
      </p>
      <p>
        观察范围 ·{" "}
        {observed
          ? instant(observed.start) + " 至 " + instant(observed.end)
          : "无有效记录时间"}{" "}
        · 时间缺失 {data.untimed} · 时间或身份冲突 {data.conflicts}
      </p>
      <p>轮次 · {statuses(data.turns)}</p>
      <p>委派 · {statuses(data.runs)}</p>
      <p>
        工具 · 累计 {duration(toolTime.sum)} · 墙钟并集{" "}
        {duration(toolTime.wall)} · {coverage(toolTime)}
      </p>
      <p>
        执行 · 各线程并集之和 {duration(execution.threads)} · 墙钟并集{" "}
        {duration(execution.wall)} · {coverage(execution)}
      </p>
      <p>
        子代理峰值 · {number(parallel.peak)} · 同线程先取并集，排除 Root，含
        Guardian · {coverage(parallel)}
      </p>
      <p>
        显式等待 · 各线程并集之和 {duration(waits.threads)} · 墙钟并集{" "}
        {duration(waits.wall)} · {coverage(waits)}
      </p>
    </>
  );
}
const dimensions = {
  all: "整体",
  agent: "代理",
  turn: "根轮次",
  model: "模型",
  effort: "推理强度",
  tool: "工具类型",
};
type Grouping = keyof typeof dimensions;
function groupLabels(actions: CardActions, dimension: Grouping) {
  const names = new Map<string, string>();
  if (dimension === "turn")
    for (const g of actions.model.groups) names.set(g.id, groupLabel(g));
  if (dimension === "agent")
    for (const [id, a] of actions.model.graph.agents)
      names.set(id, a.label === id ? id : a.label + " · " + id);
  return names;
}
function Drilldown({ scope, analysis, actions }: Props & { scope: Scope }) {
  const totals = useMemo(
    () => (scope === analysis.scope ? analysis.totals : metrics(scope)),
    [analysis, scope],
  );
  return (
    <>
      {scope !== analysis.scope && <Highlights data={totals} />}
      <Measures data={totals} />
      <TokenDetails data={totals.tokens} jump={actions.jump} />
      <MetricEvidence
        jump={actions.jump}
        totals={totals}
        analysis={analysis}
        items={scope.items}
      />
    </>
  );
}
function Breakdown(props: Props & { by: Dimension }) {
  const { by, analysis, actions } = props;
  const [selected, set] = useState("");
  const groups = useMemo(
    () => breakdown(analysis.scope, by),
    [analysis.scope, by],
  );
  const labels = useMemo(() => groupLabels(actions, by), [actions.model, by]);
  const current = groups.find((g) => g.key === selected) ?? groups[0];
  if (!current) return <p>此范围没有可分组的记录。</p>;
  return (
    <>
      <label>
        选择{dimensions[by]}{" "}
        <select value={current.key} onChange={(e) => set(e.target.value)}>
          {groups.map((g) => (
            <option key={g.key} value={g.key}>
              {labels.get(g.key) ?? g.key} · {g.scope.items.length} 项
            </option>
          ))}
        </select>
      </label>
      <Drilldown {...props} key={current.key} scope={current.scope} />
    </>
  );
}
function Details(props: Props) {
  const [by, set] = useState<Grouping>("all");
  return (
    <div className="metric-details">
      <label>
        统计分解{" "}
        <select value={by} onChange={(e) => set(e.target.value as Grouping)}>
          {Object.entries(dimensions).map(([value, name]) => (
            <option value={value} key={value}>
              {name}
            </option>
          ))}
        </select>
      </label>{" "}
      {by === "all" ? (
        <Drilldown {...props} scope={props.analysis.scope} />
      ) : (
        <Breakdown {...props} key={by} by={by} />
      )}
      <p>
        统计所选范围内的去重活动，区间按左闭右开裁剪，点按记录时刻归属。无可靠身份或边界的样本不估算耗时；仅有返回不代表工具执行结束。观察跨度只取最早和最晚记录。
      </p>
      <p>
        活动按来源筛选，委派次数归发起方。执行和并发按执行线程合并轮次及委派区间，包括父线程记录的委派。跨根轮次的子轮次不分摊耗时。活动使用完整状态，模型与推理强度仅采信明确字段。并行不代表因果或实际推理，子任务完成不代表整体成功。各来源独立采集，手动刷新后重算。
      </p>
    </div>
  );
}
export function AggregateSummary(props: Props) {
  const { totals, partial } = props.analysis;
  const [open, set] = useState(false);
  const incomplete =
    partial ||
    totals.conflicts ||
    totals.toolTime.missing ||
    totals.tokens.unknown ||
    totals.untimed ||
    totals.turns.running ||
    totals.runs.running ||
    totals.execution.missing;
  return (
    <section className="aggregate-metrics" aria-label="执行统计">
      <Highlights data={totals} />
      <details onToggle={(e) => set(e.currentTarget.open)}>
        <summary>
          {incomplete ? "部分统计 · " : ""}当前已加载的确认样本 ·
          统计分解、口径与证据
        </summary>
        {open && <Details {...props} />}
      </details>
    </section>
  );
}
