import assert from "node:assert/strict";
import test from "node:test";
import { parseRolloutText } from "../../src/lib/rollout.ts";
import { buildSessionEvidence } from "../../src/components/session-evidence/model.ts";
import { buildTaskTree } from "../../src/components/session-tree/model.ts";
import { scopeTaskTree as scopeModel } from "../../src/components/session-tree/execution-scope.ts";

const record = (type, payload, seconds = null) => ({
  type,
  payload,
  ...(seconds === null
    ? {}
    : { timestamp: `2026-11-10T00:00:${String(seconds).padStart(2, "0")}Z` }),
});
const turn = (id, parent, seconds = null) =>
  record(
    "event_msg",
    {
      type: "task_started",
      turn_id: id,
      turn_attribution: { turn_id: id, parent_turn_id: parent },
    },
    seconds,
  );
const reply = (message, seconds = null) =>
  record("event_msg", { type: "agent_message", message }, seconds);
const activity = (parent, kind, id, child = "child", seconds = null) => ({
  turn_id: parent,
  ...(seconds === null
    ? {}
    : {
        created_at_ms: Date.parse(
          `2026-11-10T00:00:${String(seconds).padStart(2, "0")}Z`,
        ),
      }),
  item_json: JSON.stringify({
    type: "subAgentActivity",
    id,
    kind,
    agentThreadId: child,
  }),
});
function tree(records, rows = []) {
  const model = buildSessionEvidence({
    entries: parseRolloutText(
      records.map((value) => JSON.stringify(value)).join("\n"),
    ),
    sources: [
      {
        database: "thread_history_1.sqlite",
        available: true,
        tables: [{ table: "thread_items", available: true, rows }],
      },
    ],
    rolloutComplete: true,
    historyComplete: true,
  });
  return { ...buildTaskTree(model), model };
}
function scopeTaskTree(tree, scope) {
  return scopeModel(tree.model, scope);
}
const texts = (value) =>
  value.turns.flatMap((turn) => turn.nodes.map((node) => node.preview));

test("同一子代理的启动与再次交互分别跟随父轮次，只显示各自完成的子轮次", () => {
  const parent = tree(
    [turn("parent-one"), turn("parent-two")],
    [
      activity("parent-one", "started", "call-one"),
      activity("parent-one", "completed", "subagent-completed-child-one"),
      activity("parent-two", "interacted", "call-two"),
      activity("parent-two", "completed", "subagent-completed-child-two"),
    ],
  );
  assert.equal(parent.children.length, 2);
  assert.deepEqual(
    parent.children.map((run) => run.turnKey),
    [parent.turns[0].id, parent.turns[1].id],
  );
  const child = tree(
    [
      turn("inherited", "other"),
      reply("继承历史"),
      turn("child-one", "parent-one"),
      reply("第一次结果"),
      turn("child-two", "parent-two"),
      reply("第二次结果"),
      turn("future", "other"),
      reply("后续独立任务"),
    ],
    [
      activity("child-one", "started", "nested-one", "reviewer-one"),
      activity("child-two", "started", "nested-two", "reviewer-two"),
    ],
  );
  const first = scopeTaskTree(child, parent.children[0].scope);
  const second = scopeTaskTree(child, parent.children[1].scope);
  assert.deepEqual(
    first.turns.map((turn) => turn.turnId),
    ["child-one"],
  );
  assert.deepEqual(
    second.turns.map((turn) => turn.turnId),
    ["child-two"],
  );
  assert.deepEqual(
    first.children.map((run) => run.link.threadId),
    ["reviewer-one"],
  );
  assert.deepEqual(
    second.children.map((run) => run.link.threadId),
    ["reviewer-two"],
  );
  assert.ok(texts(first).includes("第一次结果"));
  assert.ok(!texts(first).includes("第二次结果"));
  assert.equal(first.context.length, 0);
});

test("同一个父轮次连续两次执行同一子代理，精确完成 ID 仍可隔离无时间记录", () => {
  const parent = tree(
    [turn("parent")],
    [
      activity("parent", "started", "one"),
      activity("parent", "completed", "subagent-completed-one"),
      activity("parent", "interacted", "two"),
      activity("parent", "completed", "subagent-completed-two"),
    ],
  );
  const child = tree([
    turn("one", "parent"),
    reply("one"),
    turn("two", "parent"),
    reply("two"),
  ]);
  assert.equal(parent.children.length, 2);
  assert.deepEqual(
    scopeTaskTree(child, parent.children[0].scope).turns.map(
      (turn) => turn.turnId,
    ),
    ["one"],
  );
  assert.deepEqual(
    scopeTaskTree(child, parent.children[1].scope).turns.map(
      (turn) => turn.turnId,
    ),
    ["two"],
  );
});

test("运行中收到新消息时按命令边界拆片，后续消息和停止记录不泄漏到前片", () => {
  const parent = tree(
    [turn("parent")],
    [
      activity("parent", "started", "one", "child", 1),
      activity("parent", "interacted", "two", "child", 3),
      activity("parent", "completed", "subagent-completed-one", "child", 6),
    ],
  );
  const child = tree([
    turn("one", "parent", 1),
    reply("第一段", 2),
    reply("命令边界", 3),
    reply("第二段", 4),
    record("event_msg", { type: "task_complete", turn_id: "one" }, 6),
  ]);
  const first = scopeTaskTree(child, parent.children[0].scope);
  const second = scopeTaskTree(child, parent.children[1].scope);
  assert.ok(texts(first).includes("第一段"));
  assert.ok(!texts(first).includes("命令边界"));
  assert.ok(!texts(first).includes("第二段"));
  assert.ok(texts(second).includes("命令边界"));
  assert.ok(texts(second).includes("第二段"));
  assert.ok(!texts(second).includes("第一段"));
  assert.equal(first.turns[0].status, "状态未记录");
  assert.equal(second.turns[0].status, "已完成");
});

test("缺少完成 ID 时只接受唯一父轮次归属，缺失或歧义不回退到整个子会话", () => {
  const parent = tree([turn("parent")], [activity("parent", "started", "one")]);
  const scope = parent.children[0].scope;
  assert.equal(
    scopeTaskTree(
      tree([
        turn("one", "parent"),
        reply("关联内容"),
        turn("two", "other"),
        reply("无关内容"),
      ]),
      scope,
    ).turns.length,
    1,
  );
  const ambiguous = scopeTaskTree(
    tree([
      turn("one", "parent"),
      reply("one"),
      turn("two", "parent"),
      reply("two"),
    ]),
    scope,
  );
  assert.equal(ambiguous.turns.length, 0);
  assert.equal(ambiguous.context.length, 0);
  assert.match(ambiguous.notice, /尚未找到/);
  assert.equal(
    scopeTaskTree(tree([turn("one", "other"), reply("无关")]), scope).turns
      .length,
    0,
  );
});

test("keyed task_started 的 turn_attribution 与 SQLite 父轮次字段均可限定范围", () => {
  const child = tree([
    record("event_msg", {
      task_started: {
        turn_id: "child-one",
        turn_attribution: { parent_turn_id: "parent" },
      },
    }),
    reply("keyed"),
  ]);
  const run = tree([turn("parent")], [activity("parent", "started", "one")])
    .children[0];
  assert.equal(child.turns[0].parentTurnId, "parent");
  assert.equal(scopeTaskTree(child, run.scope).turns.length, 1);
  const sqlite = tree(
    [record("turn_context", { turn_id: "child-sqlite" })],
    [
      {
        turn_id: "child-sqlite",
        parent_turn_id: "parent",
        item_json: JSON.stringify({
          type: "agentMessage",
          text: "SQLite 补充正文",
        }),
      },
    ],
  );
  assert.equal(sqlite.turns[0].parentTurnId, "parent");
  assert.equal(
    scopeTaskTree(sqlite, run.scope).turns[0].turnId,
    "child-sqlite",
  );
});

test("JSONL 尚未加载到目标轮次时，仅展示该 turn_id 的 SQLite 证据", () => {
  const run = tree(
    [turn("parent")],
    [
      activity("parent", "started", "one"),
      activity("parent", "completed", "subagent-completed-child"),
    ],
  ).children[0];
  const child = tree(
    [],
    [
      {
        turn_id: "child",
        item_json: JSON.stringify({
          type: "agentMessage",
          text: "本次 SQL 结果",
        }),
      },
      {
        turn_id: "future",
        item_json: JSON.stringify({
          type: "agentMessage",
          text: "下一次 SQL 结果",
        }),
      },
    ],
  );
  assert.deepEqual(texts(scopeTaskTree(child, run.scope)), ["本次 SQL 结果"]);
});

test("中断与后续重启分开显示，每段保留自己的停止状态", () => {
  const parent = tree(
    [turn("parent")],
    [
      activity("parent", "started", "one", "child", 1),
      activity("parent", "interrupted", "stop", "child", 3),
      activity("parent", "interacted", "two", "child", 5),
      activity("parent", "completed", "subagent-completed-two", "child", 8),
    ],
  );
  const child = tree([
    turn("one", "parent", 1),
    reply("中断前的内容", 2),
    record("event_msg", { type: "turn_aborted", turn_id: "one" }, 3),
    turn("two", "parent", 5),
    reply("重新启动的内容", 6),
    record("event_msg", { type: "task_complete", turn_id: "two" }, 8),
  ]);
  const first = scopeTaskTree(child, parent.children[0].scope);
  const second = scopeTaskTree(child, parent.children[1].scope);
  assert.deepEqual(
    first.turns.map((turn) => turn.turnId),
    ["one"],
  );
  assert.deepEqual(
    second.turns.map((turn) => turn.turnId),
    ["two"],
  );
  assert.equal(first.turns[0].status, "已中断");
  assert.equal(second.turns[0].status, "已完成");
});

test("同一运行的追加消息缺少时间边界时不展示无法归属的正文", () => {
  const parent = tree(
    [turn("parent")],
    [
      activity("parent", "started", "one"),
      activity("parent", "interacted", "two"),
      activity("parent", "completed", "subagent-completed-child"),
    ],
  );
  const child = tree([turn("child", "parent"), reply("归属不明确的正文")]);
  assert.equal(parent.children.length, 2);
  assert.equal(scopeTaskTree(child, parent.children[0].scope).turns.length, 0);
  assert.equal(scopeTaskTree(child, parent.children[1].scope).turns.length, 0);
});

test("匹配轮次的停止事件之后追加的 JSONL 通知不会进入本次执行片段", () => {
  const run = tree(
    [turn("parent")],
    [
      activity("parent", "started", "one"),
      activity("parent", "completed", "subagent-completed-child"),
    ],
  ).children[0];
  const child = tree([
    turn("child", "parent"),
    reply("执行结果"),
    record("event_msg", { type: "task_complete", turn_id: "child" }),
    reply("停止后追加的通知"),
  ]);
  const scoped = scopeTaskTree(child, run.scope);
  assert.ok(texts(scoped).includes("执行结果"));
  assert.ok(!texts(scoped).includes("停止后追加的通知"));
});

test("父代理下一轮在子代理运行中发消息，完成活动仍归原父轮次时也按发送顺序切片", () => {
  const parent = tree(
    [turn("parent-one"), turn("parent-two")],
    [
      activity("parent-one", "started", "one", "child", 1),
      activity("parent-two", "interacted", "two", "child", 3),
      activity(
        "parent-one",
        "completed",
        "subagent-completed-child",
        "child",
        6,
      ),
    ],
  );
  const child = tree([
    turn("child", "parent-one", 1),
    reply("第一段", 2),
    reply("第二段", 4),
    record("event_msg", { type: "task_complete", turn_id: "child" }, 6),
  ]);
  const first = scopeTaskTree(child, parent.children[0].scope);
  const second = scopeTaskTree(child, parent.children[1].scope);
  assert.equal(parent.children[0].turnKey, parent.turns[0].id);
  assert.equal(parent.children[1].turnKey, parent.turns[1].id);
  assert.ok(texts(first).includes("第一段"));
  assert.ok(!texts(first).includes("第二段"));
  assert.ok(texts(second).includes("第二段"));
  assert.ok(!texts(second).includes("第一段"));
});
