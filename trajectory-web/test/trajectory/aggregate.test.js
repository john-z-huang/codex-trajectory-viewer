import test from "node:test";
import assert from "node:assert/strict";
import { buildTrajectory } from "../../src/lib/trajectory/index.ts";
import { parseRolloutText } from "../../src/lib/rollout.ts";
import {
  sessionIndex,
  buildAgentGraph,
  MAX_AGENTS,
  MAX_DEPTH,
} from "../../src/lib/trajectory/aggregate/agent-graph.ts";
import { aggregateTrajectory } from "../../src/lib/trajectory/aggregate/model.ts";
import {
  clip,
  union,
  concurrency,
} from "../../src/lib/trajectory/analysis/intervals.ts";
import { executionSegments } from "../../src/lib/trajectory/analysis/segments.ts";
import {
  metrics,
  breakdown,
  selectAgent,
} from "../../src/lib/trajectory/analysis/metrics.ts";
import {
  buildLanes,
  visibleMarks,
  viewport,
} from "../../src/lib/trajectory/analysis/lanes.ts";
import { buildTokenIndex } from "../../src/lib/trajectory/analysis/token-usage.ts";
import {
  matches,
  initialFilters,
} from "../../src/components/session-aggregate/filters.ts";

const session = (sessionId, parentThreadId, extra = {}) => ({
  id: "opaque-" + sessionId,
  sessionId,
  parentThreadId,
  cwd: "/same",
  ...extra,
});
const root = session("root");
const worker = session("worker", "root", { archived: true });
const nested = session("nested", "worker");
const guardian = session("guardian", "root", { guardian: true });
const event = (type, fields = {}, second) => ({
  type: "event_msg",
  payload: { type, ...fields },
  timestamp:
    second == null
      ? undefined
      : new Date(1800000000000 + second * 1000).toISOString(),
});
const start = (turn_id, parent_turn_id, time, root_turn_id) =>
  event(
    "task_started",
    { turn_id, turn_attribution: { parent_turn_id, root_turn_id } },
    time,
  );
const message = (message, time) => event("agent_message", { message }, time);
const delegate = (kind, id, time, agent_thread_id = "worker") =>
  event("sub_agent_activity", { kind, id, agent_thread_id }, time);
const tool = (type, time) =>
  event("exec_command_" + type, { call_id: "shared", command: "hello" }, time);
const model = (s, events) =>
  buildTrajectory({
    sessionId: s.id,
    threadId: s.sessionId,
    revision: "json",
    rolloutComplete: true,
    historyComplete: true,
    sources: [],
    entries: parseRolloutText(events.map((e) => JSON.stringify(e)).join("\n")),
  });
function assemble(pairs) {
  const graph = buildAgentGraph(
    sessionIndex(
      root,
      pairs.map(([s]) => s),
    ),
  );
  return aggregateTrajectory(
    graph,
    new Map(pairs.map(([s, events]) => [s.sessionId, model(s, events)])),
  );
}
test("图仅按明确身份递归，处理归档、Guardian、孤立会话、重复、冲突与环", () => {
  const sessions = [
    root,
    worker,
    nested,
    guardian,
    session("other"),
    session("bad", "root"),
    session("bad", "root", { id: "another" }),
    session("wrong", "root", { agent: { conflict: true } }),
  ];
  const graph = buildAgentGraph(
    sessionIndex(root, sessions),
    new Map([
      [
        "worker",
        {
          activities: new Map([
            ["root", null],
            ["missing", "extra"],
          ]),
        },
      ],
    ]),
  );
  assert.deepEqual(
    [...graph.agents.keys()],
    ["root", "worker", "guardian", "missing", "nested"],
  );
  assert.equal(graph.agents.get("worker").archived, true);
  assert.equal(graph.agents.get("guardian").guardian, true);
  assert.equal(graph.agents.get("nested").depth, 2);
  assert.equal(graph.agents.get("nested").sessionId, nested.id);
  assert.match(graph.agents.get("missing").reason, /rollout/);
  assert.match(graph.warnings.join(" "), /重复.*冲突.*循环/);
  assert.equal(
    buildAgentGraph(sessionIndex(nested, sessions)).rootSessionId,
    root.id,
  );
  assert.match(
    buildAgentGraph(sessionIndex(nested, [])).warnings[0],
    /父会话未发现/,
  );
  const loop = [session("a", "b"), session("b", "a")];
  const cyclic = buildAgentGraph(sessionIndex(loop[0], loop));
  assert.equal(cyclic.rootSessionId, undefined);
  assert.equal(cyclic.agents.size, 1);
  assert.match(cyclic.warnings.join(), /成环/);
});

const ms = (n) => 1800000000000 + n * 1000;
const span = (a, b) => ({ start: ms(a), end: ms(b) });
const complete = (turn_id, time) => event("task_complete", { turn_id }, time);
function scope(model, query = {}) {
  const items = executionSegments(model).filter((s) =>
    matches(s, { ...initialFilters, ...query }),
  );
  return {
    items,
    agents: [...model.graph.agents.values()],
    tokens: buildTokenIndex(model),
    range: query.range,
    missing: new Set(),
  };
}
test("半开区间裁剪、同线程重叠、同点交接与零时长", () => {
  assert.deepEqual(union([span(3, 7), span(1, 5), span(7, 8), span(9, 9)]), [
    span(1, 8),
  ]);
  assert.equal(clip(span(3, 6), span(6, 9)), null);
  assert.deepEqual(clip(span(2, 8), span(4, 6)), span(4, 6));
  assert.deepEqual(clip(span(5, 5), span(5, 8)), span(5, 5));
  assert.equal(
    concurrency(
      new Map([
        ["a", [span(1, 6), span(3, 4)]],
        ["b", [span(6, 8)]],
        ["c", [span(3, 3)]],
      ]),
    ),
    1,
  );
  assert.deepEqual(viewport(span(1, 6), ms(1), 2000), span(1, 3));
});
test("跨线程同 ID，Guardian 计入峰值，同线程委派和轮次取并集，筛选后裁剪", () => {
  const model = assemble([
    [
      root,
      [
        start("a", null, 0),
        delegate("started", "one", 1),
        tool("begin", 2),
        tool("end", 6),
        delegate("completed", "subagent-completed-a", 7),
        complete("a", 10),
      ],
    ],
    [
      worker,
      [start("a", "a", 2), tool("begin", 3), tool("end", 8), complete("a", 9)],
    ],
    [
      guardian,
      [
        start("g", null, 4, "a"),
        event("task_interrupted", { turn_id: "g" }, 6),
      ],
    ],
  ]);
  const whole = scope(model);
  const values = metrics(whole);
  assert.deepEqual(values.agents, {
    total: 3,
    root: 1,
    guardians: 1,
    children: 1,
    missing: 0,
  });
  assert.deepEqual(values.observed, span(0, 10));
  assert.equal(values.refs.tools.length, 2);
  assert.equal(values.toolTime.sum, 9000);
  assert.equal(values.toolTime.wall, 6000);
  assert.equal(values.execution.threads, 20000);
  assert.equal(values.parallel.peak, 2);
  assert.equal(values.turns.interrupted, 1);
  assert.equal(values.runs.completed, 1);
  assert.equal(values.waits.threads, null);
  const selected = metrics(
    scope(model, { turn: model.groups[0].id, kind: "tool", range: span(4, 6) }),
  );
  assert.equal(selected.toolTime.sum, 4000);
  assert.equal(selected.toolTime.wall, 2000);
  assert.equal(selected.parallel.peak, null);
  const boundary = metrics(scope(model, { kind: "tool", range: span(6, 8) }));
  assert.equal(boundary.refs.tools.length, 1);
  assert.equal(boundary.toolTime.sum, 2000);
  const byAgent = breakdown(whole, "agent");
  assert.equal(byAgent.length, 3);
  const rootStats = metrics(byAgent.find((g) => g.key === "root").scope);
  const workerStats = metrics(byAgent.find((g) => g.key === "worker").scope);
  assert.equal(rootStats.refs.runs.length, 1);
  assert.equal(workerStats.refs.runs.length, 0);
  assert.equal(rootStats.execution.threads, 10000);
  assert.equal(workerStats.execution.threads, 8000);
  assert.equal(workerStats.refs.execution.length, 2);
  assert.equal(rootStats.parallel.peak, null);
  assert.equal(workerStats.parallel.peak, 1);
  const filtered = selectAgent(whole, "worker");
  assert.deepEqual(metrics(filtered).execution, workerStats.execution);
  assert.equal(
    metrics(breakdown(filtered, "turn")[0].scope).execution.threads,
    8000,
  );
  assert.equal(breakdown(whole, "tool")[0].scope.items.length, 2);
  const lanes = buildLanes(whole.agents, whole.items);
  assert.deepEqual(
    lanes[0].marks.filter((m) => m.link).map((m) => m.at),
    [ms(1), ms(7)],
  );
  assert.equal(lanes[1].marks.filter((m) => m.item.target).length, 1);
  const issuer = selectAgent(whole, "root");
  const [rootLane] = buildLanes(issuer.agents, issuer.items);
  const outgoing = rootLane.marks.filter((m) => m.item.target);
  assert.deepEqual(
    outgoing.map((m) => m.link?.[0]),
    ["→", "←"],
  );
  assert.ok(outgoing.every((m) => !m.span));
});
test("连续派发不能用下一次派发构造完成；未记录时间、身份歧义和时间反转不估算", () => {
  const model = assemble([
    [
      root,
      [
        start("t", null, 0),
        delegate("started", "one", 1),
        delegate("interacted", "two", 4),
        delegate("interrupted", "end", 8),
        tool("begin", 9),
        tool("begin", 10),
        tool("end", 11),
        message("untimed"),
      ],
    ],
    [worker, [start("c", "t"), tool("begin", 3), tool("end", 1)]],
  ]);
  const data = metrics(scope(model));
  assert.equal(data.refs.runs.length, 2);
  assert.equal(data.refs.runs[0].span, null);
  assert.deepEqual(data.refs.runs[1].span, span(4, 8));
  assert.equal(data.runs.interrupted, 1);
  assert.equal(data.refs.tools.length, 1);
  assert.equal(data.toolTime.sum, null);
  assert.ok(data.conflicts >= 4);
  assert.ok(data.untimed > 0);
  assert.equal(
    metrics(scope(model, { agent: "worker", kind: "tool" })).toolTime.samples,
    0,
  );
});
test("显式 wait 等待取并集，返回不冒充工具执行完成；同轮模型和推理强度可分组", () => {
  const request = (id, time, name = "wait_agent") => ({
    ...event("function_call", { name, call_id: id, arguments: "{}" }, time),
    type: "response_item",
  });
  const response = (id, time) => ({
    ...event("function_call_output", { call_id: id, output: "{}" }, time),
    type: "response_item",
  });
  const model = assemble([
    [
      root,
      [
        start("t", null, 0),
        {
          type: "turn_context",
          payload: { turn_id: "t", model: "synthetic", effort: "high" },
        },
        request("a", 1),
        request("b", 2, "wait"),
        response("a", 4),
        response("b", 5),
        request("c", 6, "spawn_agent"),
        response("c", 9),
        request("d", 12),
        complete("t", 14),
      ],
    ],
  ]);
  const all = scope(model);
  const result = metrics(all);
  assert.equal(result.refs.tools.length, 4);
  assert.equal(result.toolTime.sum, null);
  assert.equal(result.waits.threads, 4000);
  assert.equal(result.waits.missing, 1);
  assert.equal(breakdown(all, "model")[0].key, "synthetic");
  assert.equal(breakdown(all, "effort")[0].key, "high");
});
test("来源线程冲突和未落入轮次的工具阶段不按事件重复计数", () => {
  const foreign = event(
    "exec_command_begin",
    { thread_id: "alien", call_id: "x" },
    2,
  );
  const model = assemble([
    [
      root,
      [
        tool("begin", 0),
        tool("end", 1),
        start("r", null, 2),
        foreign,
        event("exec_command_end", { thread_id: "alien", call_id: "x" }, 4),
      ],
    ],
  ]);
  const values = metrics(scope(model));
  assert.equal(values.refs.tools.length, 0);
  assert.equal(values.conflicts, 4);
});
test("多投影等待归一，委派按发起人筛选和接收人的模型归类", () => {
  const command = {
    ...event(
      "function_call",
      { call_id: "c", name: "wait_agent", arguments: "{}" },
      0,
    ),
    type: "response_item",
  };
  const item = { id: "c", type: "CollabAgentToolCall", tool: "wait" };
  const run = delegate("started", "d", 4);
  Object.assign(run.payload, { model: "child", reasoning_effort: "low" });
  const model = assemble([
    [
      root,
      [
        start("r", null, 0),
        {
          type: "turn_context",
          payload: { turn_id: "r", model: "parent", effort: "high" },
        },
        command,
        event("item_started", { item }, 1),
        event("item_completed", { item }, 3),
        run,
        delegate("completed", "end", 6),
      ],
    ],
    [worker, []],
  ]);
  const data = scope(model);
  assert.equal(metrics(data).waits.threads, 2000);
  assert.equal(scope(model, { agent: "worker" }).items.length, 0);
  const grouped = breakdown(data, "model");
  assert.equal(
    metrics(grouped.find((g) => g.key === "child").scope).parallel.wall,
    2000,
  );
  assert.equal(
    metrics(grouped.find((g) => g.key === "parent").scope).parallel.wall,
    null,
  );
  assert.ok(breakdown(data, "effort").some((g) => g.key === "low"));
});
test("委派工具经明确的调用身份双向定位，子代理向父线程回报不计为新任务", () => {
  const call = {
    ...event(
      "function_call",
      { call_id: "agent-call", name: "spawn_agent" },
      1,
    ),
    type: "response_item",
  };
  const model = assemble([
    [root, [start("r", null, 0), call, delegate("started", "agent-call", 2)]],
    [worker, [start("c", "r", 3), delegate("interacted", "report", 4, "root")]],
  ]);
  const data = scope(model);
  const { refs } = metrics(data);
  assert.equal(refs.runs.length, 1);
  assert.equal(model.commands.get(refs.tools[0].row.id)[0], refs.runs[0].row);
  const lanes = buildLanes(data.agents, data.items);
  assert.ok(
    lanes[0].marks.some((m) => m.link?.startsWith("←") && m.at === ms(4)),
  );
});
test("文件变更仅在有工具执行证据时计一次；同名 MCP 工具和残缺阶段不制造等待或次数", () => {
  const raw = (type, fields, t) => ({
    ...event(type, fields, t),
    type: "response_item",
  });
  const result = assemble([
    [
      root,
      [
        start("t", null, 0),
        raw(
          "custom_tool_call",
          { call_id: "p", name: "apply_patch", input: "patch" },
          1,
        ),
        event("patch_apply_begin", { call_id: "p" }, 2),
        event("patch_apply_end", { call_id: "p", success: true }, 4),
        raw("custom_tool_call_output", { call_id: "p", output: "ok" }, 5),
        event(
          "item_completed",
          { item: { id: "other-file", type: "fileChange" } },
          6,
        ),
        event("mcp_tool_call_begin", { tool: "wait", call_id: "remote" }, 7),
        event("mcp_tool_call_end", { tool: "wait", call_id: "remote" }, 8),
        event("exec_command_begin", {}, 9),
        event("exec_command_end", {}, 12),
        complete("t", 13),
      ],
    ],
  ]);
  const all = metrics(scope(result));
  assert.deepEqual(
    all.refs.tools.map((s) => s.tool),
    ["apply_patch", "wait"],
  );
  assert.equal(all.toolTime.sum, 3000);
  assert.equal(all.waits.samples, 0);
  assert.equal(all.waits.threads, null);
  assert.equal(all.conflicts, 2);
  assert.equal(metrics(scope(result, { kind: "tool" })).refs.tools.length, 2);
  assert.equal(metrics(scope(result, { kind: "file" })).refs.tools.length, 1);
});
test("等待返回早于执行结束时不提供精确等待时间，模型切换后不继承旧的轮次配置", () => {
  const item = { id: "w", type: "CollabAgentToolCall", tool: "wait" };
  const data = scope(
    assemble([
      [
        root,
        [
          start("t", null, 0),
          {
            type: "turn_context",
            payload: { turn_id: "t", model: "old", effort: "high" },
          },
          event(
            "thread_settings_applied",
            { thread_settings: { model: "new" } },
            1,
          ),
          {
            ...event(
              "function_call",
              { name: "wait_agent", call_id: "w", arguments: "{}" },
              2,
            ),
            type: "response_item",
          },
          event("item_started", { item }, 3),
          {
            ...event("function_call_output", { call_id: "w", output: "ok" }, 4),
            type: "response_item",
          },
          event("item_completed", { item }, 9),
          complete("t", 10),
        ],
      ],
    ]),
  );
  const stats = metrics(data);
  assert.equal(stats.refs.waits.length, 1);
  assert.equal(stats.waits.threads, null);
  assert.equal(stats.refs.waits[0].model, undefined);
  assert.equal(stats.refs.waits[0].effort, undefined);
});
test("请求晚于执行阶段或等待身份与命令证据矛盾时不推算等待", () => {
  const request = (call_id, time) => ({
    ...event(
      "function_call",
      { name: "wait_agent", call_id, arguments: "{}" },
      time,
    ),
    type: "response_item",
  });
  const item = { type: "CollabAgentToolCall", id: "backward", tool: "wait" };
  const result = assemble([
    [
      root,
      [
        start("t", null, 0),
        request("backward", 5),
        event("item_started", { item }, 2),
        event("item_completed", { item }, 3),
        request("shared", 6),
        tool("begin", 7),
        tool("end", 8),
        complete("t", 10),
      ],
    ],
  ]);
  const stats = metrics(scope(result));
  assert.equal(stats.refs.tools[0].conflict, true);
  assert.equal(stats.waits.threads, null);
  assert.equal(stats.toolTime.sum, null);
  assert.equal(stats.refs.tools.length, 1);
  assert.ok(stats.conflicts > 1);
});
test("百线程密集事件按窗口聚合，缩放后可逐个定位", (t) => {
  const agents = Array.from({ length: 100 }, (_, i) =>
    session("s" + i, "root"),
  );
  const data = [
    [root, [start("r", null, 0), complete("r", 400)]],
    ...agents.map((a) => [
      a,
      [
        start("child", "r", 1),
        ...Array.from({ length: 100 }, (_, i) => message("m" + i, i + 2)),
        complete("child", 103),
      ],
    ]),
  ];
  const model = assemble(data);
  const before = performance.now();
  const whole = scope(model);
  const lanes = buildLanes(whole.agents, whole.items);
  const summary = metrics(whole);
  const indexed = performance.now();
  const marks = lanes
    .slice(0, 24)
    .flatMap((l) => visibleMarks(l, span(0, 400)).clusters);
  const windowed = performance.now();
  assert.equal(summary.parallel.peak, 100);
  assert.ok(marks.length < 24 * 15);
  const zoom = visibleMarks(lanes[1], span(10, 11)).clusters.filter(
    (c) => c.marks[0].item.row.activity?.kind === "assistant",
  );
  assert.equal(zoom[0].marks.length, 1);
  assert.equal(zoom[0].marks[0].item.row.activity.display.text, "m8");
  t.diagnostic(
    JSON.stringify({
      agents: lanes.length,
      activities: model.activityCount,
      indexAndStatsMs: indexed - before,
      first24Ms: windowed - indexed,
      visible: marks.length,
    }),
  );
});

test("没有时间的子轮次标题不遮蔽活动时间，冲突的完成 ID 保持未归属", () => {
  const result = assemble([
    [
      root,
      [
        start("a"),
        message("later", 7),
        delegate("completed", "subagent-completed-contradiction", 8),
        start("b"),
      ],
    ],
    [
      worker,
      [
        start("child", "a"),
        message("early", 2),
        event("task_complete", { turn_id: "child" }, 8),
        start("contradiction", "b", 4),
        message("unsafe", 5),
      ],
    ],
  ]);
  const rows = [...result.rows.values()].filter(
    (r) => r.activity?.kind === "assistant",
  );
  assert.deepEqual(
    rows.map((r) => r.activity.display.text),
    ["early", "later", "unsafe"],
  );
  assert.equal(rows[2].rootId, undefined);
  assert.match(rows[2].warning, /冲突/);
  assert.equal(result.groups[0].rows[0].time, null);
});

test("代理图上限保留已确认结果", () => {
  const wide = Array.from({ length: MAX_AGENTS + 1 }, (_, i) =>
    session("a" + i, "root"),
  );
  const deep = Array.from({ length: MAX_DEPTH + 2 }, (_, i) =>
    session("a" + i, i ? "a" + (i - 1) : "root"),
  );
  for (const [list, limit] of [
    [wide, MAX_AGENTS],
    [deep, MAX_DEPTH + 1],
  ]) {
    const graph = buildAgentGraph(sessionIndex(root, list));
    assert.equal(graph.agents.size, limit);
    assert.match(graph.warnings[0], /上限/);
  }
});
test("并发同名调用按线程隔离，保留生命周期、来源顺序和嵌套命令位置", () => {
  const result = assemble([
    [
      root,
      [
        start("t", null, 0),
        delegate("started", "first", 1),
        tool("begin", 3),
        tool("end", 9),
        delegate("completed", "subagent-completed-t", 10),
      ],
    ],
    [
      worker,
      [
        start("t", "t", 2),
        tool("begin", 2),
        tool("end", 8),
        delegate("started", "nested-run", 5, "nested"),
        message("late", 4),
      ],
    ],
    [nested, [start("t", "t", 6), message("nested", 7)]],
    [guardian, [start("g", null, 4, "t"), message("checked", 5)]],
  ]);
  const rows = result.groups[0].rows;
  const tools = rows.filter((r) => r.activity?.kind === "tool");
  assert.deepEqual(
    tools.map((r) => r.agent.threadId),
    ["worker", "root"],
  );
  assert.equal(new Set(tools.map((r) => r.id)).size, 2);
  assert.deepEqual(
    tools.map((r) => r.activity.durationMs),
    [6000, 6000],
  );
  const review = rows.find((r) => r.activity?.display.text === "nested");
  assert.equal(result.rows.get(review.delegationId).agent.threadId, "worker");
  assert.ok(rows.some((r) => r.agent.guardian));
  assert.ok(rows.find((r) => r.activity?.display.text === "late").timeConflict);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
});
test("跨父轮的追加命令按半开窗口分段，无时间和停止后消息保持未归属", () => {
  const result = assemble([
    [
      root,
      [
        start("first"),
        delegate("started", "one", 1),
        start("second"),
        delegate("interacted", "two", 3),
        {
          ...delegate("completed", "subagent-completed-job", 6),
          turn_id: "first",
        },
      ],
    ],
    [
      worker,
      [
        start("job", "first", 1),
        message("a", 2),
        message("b", 3),
        message("unknown"),
        event("task_complete", { turn_id: "job" }, 6),
        { ...message("after", 7), turn_id: "job" },
      ],
    ],
  ]);
  const texts = (group) =>
    group.rows
      .filter((r) => r.activity?.kind === "assistant")
      .map((r) => r.activity.display.text);
  assert.deepEqual(result.groups.map(texts), [
    ["a"],
    ["b"],
    ["unknown", "after"],
  ]);
  assert.equal(result.groups[2].root, undefined);
  const all = scope(result);
  assert.equal(metrics(all).parallel.wall, 5000);
  const [first, second] = breakdown(all, "turn");
  assert.equal(metrics(first.scope).parallel.wall, null);
  assert.equal(metrics(second.scope).parallel.wall, 3000);
  const clipped = scope(result, { range: span(4, 5) });
  assert.ok(
    !breakdown(clipped, "turn").some(
      (g) =>
        g.key === result.groups[0].id &&
        g.scope.items.some((i) => i.row.crossesRoots),
    ),
  );
});
test("冲突或缺失的轮次归属不以时间猜测，完成 ID 能独立确认子轮次", () => {
  const result = assemble([
    [
      root,
      [
        start("a"),
        delegate("completed", "subagent-completed-known", 8),
        start("b"),
      ],
    ],
    [
      worker,
      [
        start("known"),
        message("known", 1),
        start("none"),
        message("none", 2),
        start("conflict", "b", 3, "a"),
        message("ambiguous", 4),
      ],
    ],
  ]);
  const rows = [...result.rows.values()].filter(
    (r) => r.activity?.kind === "assistant",
  );
  assert.deepEqual(
    rows.map((r) => r.rootId),
    [result.groups[0].id, undefined, undefined],
  );
  assert.ok(rows[0].delegationId);
  const data = scope(result);
  const lanes = buildLanes(data.agents, data.items);
  assert.ok(
    lanes[0].marks.some((m) => m.link?.startsWith("←") && m.at === ms(8)),
  );
  assert.ok(
    lanes[1].marks.some((m) => m.item.target && m.at === ms(8) && !m.span),
  );
  assert.equal(metrics(data).refs.runs.length, 0);
  assert.match(rows[2].warning, /冲突/);
});

test("元数据和其他父线程活动相互矛盾时停止关联整个冲突分支", () => {
  const graph = buildAgentGraph(
    sessionIndex(root, [root, worker, nested, guardian]),
    new Map([["guardian", { activities: new Map([["worker", null]]) }]]),
  );
  assert.deepEqual([...graph.agents.keys()], ["root", "guardian"]);
  assert.match(graph.warnings.join(), /worker.*冲突/);
});

test("连续三轮指挥同一子轮次，按命令边界定位中间轮次并保留全部证据", () => {
  const result = assemble([
    [
      root,
      [
        start("first"),
        delegate("started", "one", 1),
        start("second"),
        delegate("interacted", "two", 3),
        start("third"),
        delegate("interacted", "three", 5),
        delegate("completed", "subagent-completed-job", 7),
      ],
    ],
    [
      worker,
      [
        start("job", "first", 1),
        message("a", 2),
        message("b", 3),
        message("c", 5),
        message("late", 8),
      ],
    ],
  ]);
  const messages = [...result.rows.values()].filter(
    (r) => r.activity?.kind === "assistant",
  );
  assert.deepEqual(
    messages.map((r) => [
      r.activity.display.text,
      result.rows.get(r.delegationId)?.turn.turnId,
      result.groups.find((g) => g.id === r.rootId)?.root?.turnId,
    ]),
    [
      ["a", "first", "first"],
      ["b", "second", "second"],
      ["c", "third", "third"],
      ["late", undefined, undefined],
    ],
  );
});

test("追加命令缺失时间时不把未知范围内的消息全部归到首轮", () => {
  const result = assemble([
    [
      root,
      [
        start("first"),
        delegate("started", "one", 1),
        start("second"),
        delegate("interacted", "two"),
        delegate("completed", "subagent-completed-job", 7),
      ],
    ],
    [worker, [start("job", "first", 1), message("ambiguous", 4)]],
  ]);
  const record = [...result.rows.values()].find(
    (r) => r.activity?.display.text === "ambiguous",
  );
  assert.equal(record.delegationId, undefined);
  assert.equal(record.rootId, undefined);
  assert.match(record.warning, /时间范围/);
});

test("同一父轮次的两次独立委派只关联范围内的活动，间隔记录保留已知父轮次", () => {
  const result = assemble([
    [
      root,
      [
        start("a"),
        delegate("started", "one", 1),
        delegate("interrupted", "stop", 3),
        delegate("interacted", "two", 5),
        delegate("completed", "subagent-completed-job", 8),
      ],
    ],
    [
      worker,
      [
        start("job", "a", 1),
        message("a", 2),
        message("gap", 4),
        message("b", 6),
      ],
    ],
  ]);
  const messages = result.groups[0].rows.filter(
    (r) => r.activity?.kind === "assistant",
  );
  assert.deepEqual(
    messages.map(
      (r) =>
        result.rows.get(r.delegationId)?.activity.events[0].facts.delegation.id,
    ),
    ["one", undefined, "two"],
  );
  assert.match(messages[1].warning, /范围/);
});

test("父代理跨根轮次继续执行时，孙代理按实际委派位置归属，明确矛盾仍告警", () => {
  for (const rootId of ["second", undefined, "first"]) {
    const result = assemble([
      [
        root,
        [
          start("first"),
          delegate("started", "one", 1),
          start("second"),
          delegate("interacted", "two", 4),
          delegate("completed", "subagent-completed-child", 11),
        ],
      ],
      [
        worker,
        [
          start("child", "first", 2),
          message("prior", 3),
          delegate("started", "spawn", 6, "nested"),
          delegate("completed", "subagent-completed-grand", 9, "nested"),
        ],
      ],
      [nested, [start("grand", "child", 7, rootId), message("review", 8)]],
    ]);
    const rows = [...result.rows.values()].filter(
      (r) => r.agent.threadId === "nested",
    );
    assert.equal(rows.length, 2);
    for (const row of rows) {
      if (rootId === "first") {
        assert.equal(row.rootId, undefined);
        assert.match(row.warning, /冲突/);
      } else {
        assert.equal(row.rootId, result.groups[1].id);
        assert.equal(
          result.rows.get(row.delegationId).agent.threadId,
          "worker",
        );
      }
    }
  }
});

test("同线程时间缺失不掩盖后续倒退，保留局部顺序且不补写时间", () => {
  const result = assemble([
    [
      root,
      [start("a"), message("one", 9), message("unknown"), message("two", 3)],
    ],
  ]);
  const rows = result.groups[0].rows;
  assert.deepEqual(
    rows.map((row) => row.activity.display.text),
    ["one", "unknown", "two"],
  );
  assert.equal(rows[1].time, null);
  assert.equal(rows[2].timeConflict, true);
});
