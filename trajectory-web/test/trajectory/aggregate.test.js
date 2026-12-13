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
