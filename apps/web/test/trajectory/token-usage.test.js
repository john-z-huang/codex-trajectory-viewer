import assert from "node:assert/strict";
import test from "node:test";
import {
  filtered,
  initialFilters,
  matches,
} from "../../src/components/session-aggregate/filters.ts";
import { projectRolloutLines } from "../../src/lib/rollout.ts";
import { buildTrajectory } from "../../src/lib/trajectory/index.ts";
import {
  buildAgentGraph,
  sessionIndex,
} from "../../src/lib/trajectory/aggregate/agent-graph.ts";
import { aggregateTrajectory } from "../../src/lib/trajectory/aggregate/model.ts";
import { executionSegments } from "../../src/lib/trajectory/analysis/segments.ts";
import {
  buildTokenIndex,
  tokenUsage,
} from "../../src/lib/trajectory/analysis/token-usage.ts";

function usage(n) {
  return {
    input_tokens: 10 * n,
    cached_input_tokens: 6 * n,
    output_tokens: 5 * n,
    reasoning_output_tokens: 2 * n,
    total_tokens: 15 * n,
  };
}
function record(response_id, n, thread_id = "root") {
  return {
    type: "token_usage_record",
    payload: {
      thread_id,
      response_id,
      turn_id: "t",
      root_turn_id: "t",
      usage: usage(n),
      thread_token_usage: usage(40),
      turn_token_usage: usage(10),
    },
  };
}
function count(total, last, window = 1000) {
  return {
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: usage(total),
        last_token_usage: usage(last),
        model_context_window: window,
      },
    },
  };
}
function context(model) {
  return {
    type: "turn_context",
    payload: { turn_id: "t", model, effort: "high" },
  };
}
function aggregate(records, entry = "root") {
  const sessions = Object.keys(records).map((sessionId) => ({
    id: "opaque-" + sessionId,
    sessionId,
    parentThreadId: sessionId === "root" ? null : "root",
  }));
  const graph = buildAgentGraph(
    sessionIndex(
      sessions.find((s) => s.sessionId === entry),
      sessions,
    ),
  );
  const models = new Map();
  for (const { id, sessionId } of sessions) {
    const lines = records[sessionId].map((record, i) => ({
      lineNumber: i + 1,
      raw: JSON.stringify(record),
    }));
    const entries = projectRolloutLines(lines, {
      sessionId: id,
      revision: "v1",
    });
    models.set(
      sessionId,
      buildTrajectory({
        sessionId: id,
        threadId: sessionId,
        entries,
        rolloutComplete: true,
        historyComplete: true,
        sources: [],
      }),
    );
  }
  return aggregateTrajectory(graph, models);
}
function summary(records) {
  const model = aggregate(records);
  return tokenUsage(buildTokenIndex(model), model.rows.values());
}
test("独立响应优先，按线程和响应去重，不叠加累计量、缓存和推理子项", () => {
  const model = aggregate({
    root: [
      context("alpha"),
      count(1, 1),
      count(2, 1),
      record("r", 2),
      record("r", 2),
    ],
    child: [record("r", 2), record("r", 1, "child")],
  });
  const index = buildTokenIndex(model);
  const rows = [...model.rows.values()];
  const total = tokenUsage(index, [...rows, ...rows]);
  assert.deepEqual(
    [
      total.input,
      total.cachedInput,
      total.output,
      total.reasoning,
      total.total,
    ],
    [30, 18, 15, 6, 45],
  );
  assert.deepEqual(
    [total.samples, total.inferred, total.duplicates, total.unknown],
    [2, 0, 1, 1],
  );
  assert.equal(
    tokenUsage(
      index,
      rows.filter((r) => r.agent.threadId === "child"),
    ).total,
    15,
  );
  assert.equal(
    total.snapshots.find((s) => s.source === "token_count").total,
    30,
  );
  const event = rows.find(
    (r) => r.activity?.events[0].facts.type === "turn_context",
  ).activity.events[0];
  assert.equal(event.facts.model, "alpha");
  assert.equal(event.facts.reasoningEffort, "high");
  assert.ok(
    total.evidenceIds.every(
      (id) => model.rows.get(id).activity.events[0].locator.revision === "v1",
    ),
  );
});
test("旧版 token_count 仅使用可对账的增量，按活动筛选时保留前置基线证据", () => {
  const keyed = {
    type: "event_msg",
    payload: { token_count: { info: count(6, 2).payload.info } },
  };
  const model = aggregate({
    root: [context("alpha"), count(4, 3), keyed, count(6, 2), count(9, 1)],
  });
  const index = buildTokenIndex(model);
  const rows = [...model.rows.values()].filter((r) => index.has(r.id));
  const report = tokenUsage(index, rows);
  assert.deepEqual(
    [report.samples, report.inferred, report.total, report.duplicates],
    [1, 1, 30, 1],
  );
  assert.equal(report.snapshots[0].scope, "thread");
  assert.equal(report.snapshots[0].cachedInput, 54);
  assert.equal(report.snapshots[0].total, 135);
  assert.equal(tokenUsage(index, [rows[0]]).total, null);
  assert.deepEqual(
    new Set(tokenUsage(index, [rows[1]]).evidenceIds),
    new Set([rows[0].id, rows[1].id]),
  );
  rows[1].activity.events[0].locator.revision = "stale";
  const stale = tokenUsage(index, [rows[1]]);
  assert.equal(stale.total, null);
  assert.match(stale.warnings.join(), /版本/);
  const mixed = tokenUsage(buildTokenIndex(model), rows);
  assert.equal(mixed.total, null);
  assert.match(mixed.warnings.join(), /版本/);
});
test("计数回退、模型与窗口变化、压缩、恢复和继承上下文不会生成跨界差值", () => {
  const report = summary({
    root: [
      context("alpha"),
      count(4, 1),
      count(1, 1),
      context("beta"),
      count(2, 1),
      count(3, 1, 2000),
      { type: "compacted", payload: {} },
      count(5, 2, 2000),
      { type: "session_meta", payload: { id: "root" } },
      count(6, 1, 2000),
    ],
    child: [count(2, 1), count(3, 1)],
  });
  assert.equal(report.samples, 0);
  assert.equal(report.total, null);
  assert.match(report.warnings.join(), /重置/);
  assert.match(report.warnings.join(), /继承/);
  assert.equal(report.snapshots.length, 2);
});
test("设置变化、回滚与压缩中断差分，后续同范围快照可重新建立基线", () => {
  for (const payload of [
    {
      type: "thread_settings_applied",
      thread_id: "root",
      thread_settings: { model: "beta" },
    },
    { type: "thread_rolled_back", num_turns: 1 },
    { context_compacted: {} },
    { type: "model_reroute", from_model: "alpha", to_model: "beta" },
  ]) {
    const model = aggregate({
      root: [
        context("alpha"),
        count(1, 1),
        { type: "event_msg", payload },
        count(2, 1),
        count(3, 1),
      ],
    });
    const index = buildTokenIndex(model);
    const rows = [...model.rows.values()].filter((row) => index.has(row.id));
    assert.equal(tokenUsage(index, [rows[1]]).total, null);
    assert.equal(tokenUsage(index, [rows[2]]).total, 15);
  }
});
test("相同模型的上下文重建和损坏的 keyed 快照也会中断差分", () => {
  const recovered = context("alpha");
  recovered.payload.comp_hash = "new-context";
  for (const boundary of [
    recovered,
    { type: "event_msg", payload: { token_count: null } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "t" } },
  ]) {
    const report = summary({
      root: [context("alpha"), count(1, 1), boundary, count(2, 1)],
    });
    assert.equal(report.total, null);
    assert.equal(report.snapshots[0].total, 30);
  }
});
test("同一线程非用量证据的版本冲突阻断差分，其他线程的有效用量保留", () => {
  const model = aggregate({
    root: [
      { type: "event_msg", payload: { type: "task_started", turn_id: "t" } },
      count(1, 1),
      {
        type: "event_msg",
        payload: { type: "agent_message", message: "sample" },
      },
      count(2, 1),
    ],
    child: [record("other", 2, "child")],
  });
  const report = () => tokenUsage(buildTokenIndex(model), model.rows.values());
  assert.equal(report().total, 45);
  for (const position of [1, 3]) {
    const { locator } = model.groups[0].root.events.find(
      (event) => event.locator.position === position,
    );
    locator.revision = "v2";
    const result = report();
    assert.equal(result.total, 30);
    assert.match(result.warnings.join(), /版本/);
    locator.revision = "v1";
  }
});
test("继承范围和复制的线程元数据阻止匿名快照归属，保留独立响应", () => {
  const meta = (fields) => ({
    type: "session_meta",
    payload: { id: "root", ...fields },
  });
  for (const inherited of [
    { history_base: { thread_id: "prior", end_ordinal_exclusive: 4 } },
    { forked_from_ordinal_exclusive: 4 },
    { subagent_history_start_ordinal: 4 },
    { source: { subagent: { thread_spawn: { parent_thread_id: "parent" } } } },
    { source: { sub_agent: { thread_spawn: { parent_thread_id: "parent" } } } },
    { source: { subAgent: { thread_spawn: { parent_thread_id: "parent" } } } },
    { id: "prior" },
  ]) {
    const rows = [
      meta({}),
      meta(inherited),
      context("alpha"),
      count(1, 1),
      count(2, 1),
    ];
    const report = summary({ root: rows });
    assert.equal(report.total, null);
    assert.equal(report.snapshots[0].total, 30);
    assert.match(report.warnings.join(), /继承/);
    assert.equal(summary({ root: [...rows, record("own", 1)] }).total, 15);
  }
});
test("拒绝冲突响应、无响应身份、异常子项和估算值；明确为零和缺失分项分开处理", () => {
  const invalid = record("invalid", 1);
  invalid.payload.usage.cached_input_tokens = 11;
  const contextFill = count(0, 0);
  contextFill.payload.info.total_token_usage.total_tokens = 1000;
  const rejected = summary({
    root: [
      record("conflict", 1),
      record("conflict", 2),
      record(null, 1),
      invalid,
      contextFill,
    ],
  });
  assert.equal(rejected.total, null);
  assert.equal(rejected.unknown, 5);
  assert.match(rejected.warnings.join(), /冲突/);
  const partial = record("partial", 2);
  delete partial.payload.usage.reasoning_output_tokens;
  const measured = summary({ root: [record("zero", 0), partial] });
  assert.equal(measured.samples, 2);
  assert.equal(measured.total, 30);
  assert.equal(measured.reasoning, null);
  assert.equal(summary({ root: [record("zero", 0)] }).total, 0);
  assert.equal(summary({ root: [context("alpha")] }).total, null);
});
test("单响应和同条累计各分项需相容，缺省或重置后不跨记录比较", () => {
  const tooLarge = record("large", 3);
  tooLarge.payload.turn_token_usage = usage(2);
  tooLarge.payload.thread_token_usage = usage(1);
  const crossed = record("crossed", 1);
  crossed.payload.thread_token_usage.cached_input_tokens = 10;
  const rejected = summary({ root: [tooLarge, crossed] });
  assert.equal(rejected.total, null);
  assert.equal(rejected.snapshots.length, 0);
  assert.equal(rejected.unknown, 2);
  const reset = record("new", 1);
  reset.payload.thread_token_usage = usage(1);
  delete reset.payload.turn_token_usage;
  const measured = summary({ root: [record("old", 3), reset] });
  assert.equal(measured.total, 60);
  assert.equal(measured.snapshots[0].total, 15);
});
test("重复响应可缺省根轮次，后续明确的根轮次冲突撤销所有投影的计入", () => {
  const missing = record("r", 1);
  delete missing.payload.root_turn_id;
  const a = record("r", 1);
  const b = record("r", 1);
  b.payload.root_turn_id = "other";
  for (const root of [
    [missing, a],
    [a, missing],
  ]) {
    const report = summary({ root });
    assert.equal(report.total, 15);
    assert.equal(report.duplicates, 1);
  }
  for (const root of [
    [a, b],
    [missing, a, b, a],
  ]) {
    const model = aggregate({ root });
    const index = buildTokenIndex(model);
    const report = tokenUsage(index, model.rows.values());
    assert.equal(report.total, null);
    assert.equal(report.unknown, root.length);
    assert.equal(report.evidenceIds.length, root.length);
    for (const row of model.rows.values())
      assert.match(tokenUsage(index, [row]).warnings.join(), /根轮次.*冲突/);
  }
});
test("session_id 指向真实根线程，子代理入口不冒充根线程，缺值不判冲突", () => {
  const own = record("r", 1, "child");
  own.payload.session_id = "root";
  const foreign = record("r", 1, "child");
  foreign.payload.session_id = "another-root";
  const missing = record("r", 1, "child");
  const select = (child, entry) => {
    const model = aggregate({ root: [context("alpha")], child }, entry);
    return tokenUsage(buildTokenIndex(model), model.rows.values());
  };
  for (const entry of ["root", "child"]) {
    assert.equal(select([own, missing], entry).total, 15);
    const rejected = select([missing, own, foreign], entry);
    assert.equal(rejected.total, null);
    assert.equal(rejected.snapshots.length, 0);
    assert.match(rejected.warnings.join(), /会话.*冲突/);
  }
  assert.equal(select([foreign], "root").total, null);
  const anonymous = record(null, 1, "child");
  anonymous.payload.session_id = "another-root";
  assert.equal(select([anonymous], "root").snapshots.length, 0);
});
test("未归属快照不取差值，冲突或缺线程 ID 不给当前代理分配响应量与累计值", () => {
  const orphan = record("orphan", 1);
  delete orphan.payload.thread_id;
  const report = summary({
    root: [
      count(1, 1),
      count(2, 1),
      record("copy", 2, "foreign"),
      { ...record("conflict", 2), thread_id: "foreign" },
      orphan,
    ],
  });
  assert.equal(report.total, null);
  assert.equal(report.unknown, 5);
  assert.deepEqual(
    report.snapshots.map((s) => s.source),
    ["token_count"],
  );
  assert.match(report.warnings.join(), /线程标识冲突/);
  assert.equal(report.evidenceIds.length, 5);
});
test("分页 Token 筛选保留响应与快照证据，子线程未归属根轮次的用量仅计入自身", () => {
  const child = record("c", 1, "child");
  delete child.payload.root_turn_id;
  const model = aggregate({
    root: [context("alpha"), count(1, 1), record("r", 2)],
    child: [child],
  });
  const index = buildTokenIndex(model);
  const segments = executionSegments(model);
  function select(criteria) {
    const filters = {
      ...initialFilters,
      kind: "event/token-usage",
      ...criteria,
    };
    const ids = new Set(
      segments.filter((s) => matches(s, filters)).map((s) => s.row.id),
    );
    return filtered(model.groups, ids, new Set()).flatMap((item) =>
      item.row ? [item.row] : [],
    );
  }
  const root = select({ turn: model.groups[0].id });
  assert.equal(tokenUsage(index, root).total, 30);
  assert.deepEqual(
    root.map((row) => row.activity.events[0].facts.type),
    ["token_count", "token_usage_record"],
  );
  const own = tokenUsage(index, select({ agent: "child" }));
  assert.equal(own.total, 15);
  assert.equal(own.evidenceIds.length, 1);
  const row = model.rows.get(own.evidenceIds[0]);
  assert.equal(row.rootId, undefined);
  const evidence = row.activity.events[0];
  assert.equal(model.evidence.get(evidence.id), row);
  assert.equal(evidence.entry.originalLocator.sessionId, "opaque-child");
  assert.equal(evidence.entry.originalLocator.lineNumber, 1);
  assert.equal(evidence.entry.originalLocator.revision, "v1");
});
