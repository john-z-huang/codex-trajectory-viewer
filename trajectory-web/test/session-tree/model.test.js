import assert from "node:assert/strict";
import test from "node:test";
import { parseRolloutText } from "../../src/lib/rollout.ts";
import { buildSessionEvidence } from "../../src/components/session-evidence/model.ts";
import { buildTaskTree } from "../../src/components/session-tree/model.ts";

function project(records, rows = [], subagents = []) {
  const input = {
    entries: parseRolloutText(
      records
        .map((record) =>
          typeof record === "string" ? record : JSON.stringify(record),
        )
        .join("\n"),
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
  };
  return buildTaskTree(buildSessionEvidence(input), subagents);
}
const record = (type, payload) => ({
  type,
  payload,
  timestamp: "2026-11-10T00:00:00Z",
});
const turn = (id) => record("turn_context", { turn_id: id });
const item = (type, fields) => record("response_item", { type, ...fields });

test("会话树按轮次展示请求、思考、工具及答复，工具关联保留多来源证据", () => {
  const tree = project(
    [
      turn("one"),
      record("event_msg", { type: "user_message", message: "检查结果" }),
      item("reasoning", { summary: [{ text: "先核对证据" }] }),
      item("function_call", {
        call_id: "call-one",
        name: "inspect",
        arguments: "{}",
      }),
      item("function_call_output", {
        call_id: "call-one",
        id: "output-one",
        output: "done",
      }),
      record("event_msg", { type: "agent_message", message: "核对完成" }),
      turn("two"),
    ],
    [
      {
        turn_id: "one",
        item_id: "output-one",
        item_json: JSON.stringify({
          type: "functionCallOutput",
          call_id: "call-one",
          output: "SQL done",
        }),
      },
    ],
  );
  assert.equal(tree.turns.length, 2);
  const nodes = tree.turns[0].nodes;
  assert.deepEqual(
    nodes.filter((node) => node.kind !== "context").map((node) => node.kind),
    ["request", "reasoning", "tool", "answer"],
  );
  const tool = nodes.find((node) => node.kind === "tool");
  assert.equal(tool.events.length, 3);
  assert.deepEqual(
    [...new Set(tool.events.map((event) => event.source))].sort(),
    ["jsonl", "sqlite"],
  );
  assert.equal(new Set(tool.events.map((event) => event.id)).size, 3);
  assert.match(tool.preview, /调用 → 结果已返回/);
});

test("子任务仅由明确活动归入轮次，缺失轨迹和未确定归属均保留", () => {
  const tree = project(
    [turn("one")],
    [
      {
        turn_id: "one",
        item_json: JSON.stringify({
          type: "subAgentActivity",
          kind: "started",
          agentThreadId: "child-one",
          agentPath: "/root/worker",
        }),
      },
      {
        turn_id: "one",
        item_json: JSON.stringify({
          type: "subAgentActivity",
          kind: "completed",
          agentThreadId: "child-one",
          agentPath: "/root/worker",
        }),
      },
    ],
    [
      {
        threadId: "child-two",
        available: false,
        agent: null,
        reason: "missing",
        activityStatus: null,
      },
    ],
  );
  assert.equal(tree.children.length, 2);
  const child = tree.children.find(
    (child) => child.link.threadId === "child-one",
  );
  assert.equal(child.turnKey, tree.turns[0].id);
  assert.equal(child.events.length, 2);
  const anchor = tree.turns[0].nodes.find((node) => node.id === child.nodeId);
  assert.equal(anchor.kind, "activity");
  assert.equal(anchor.events[0].entry.subagentActivity.kind, "started");
  assert.equal(child.link.available, false);
  assert.equal(
    tree.children.find((child) => child.link.threadId === "child-two").turnKey,
    null,
  );
  assert.equal(
    tree.turns[0].status,
    "状态未记录",
    "子代理完成不代表父轮次完成",
  );
});

test("未知及损坏事件保留为证据，重复call_id不会被强行合并", () => {
  const tree = project([
    turn("one"),
    "{broken",
    record("future_event", { hello: true }),
    item("function_call", { call_id: "duplicate", name: "one" }),
    item("function_call", { call_id: "duplicate", name: "two" }),
    item("function_call_output", { call_id: "duplicate", output: "ambiguous" }),
  ]);
  assert.equal(
    tree.turns[0].nodes.filter((node) => node.kind === "tool").length,
    3,
  );
  const context = tree.turns[0].nodes
    .filter((node) => node.kind === "context")
    .flatMap((node) => node.events);
  assert.ok(context.some((event) => event.entry.kind === "invalid"));
  assert.ok(context.some((event) => event.entry.raw.includes("future_event")));
  assert.equal(tree.turns[0].nodes.flatMap((node) => node.events).length, 6);
});

test("同轮多次消息保留执行顺序，不把中途答复移动到工具活动之后", () => {
  const tree = project([
    turn("one"),
    record("event_msg", { type: "user_message", message: "检查" }),
    record("event_msg", { type: "agent_message", message: "先执行检查" }),
    item("function_call", { name: "inspect", call_id: "one" }),
    item("function_call_output", { output: "done", call_id: "one" }),
    item("reasoning", { summary: [{ text: "继续核对" }] }),
    record("event_msg", { type: "agent_message", message: "核对完成" }),
  ]);
  const nodes = tree.turns[0].nodes.filter((node) => node.kind !== "context");
  assert.deepEqual(
    nodes.map((node) => node.kind),
    ["request", "answer", "tool", "reasoning", "answer"],
  );
  assert.equal(nodes[1].preview, "先执行检查");
  assert.equal(nodes[4].preview, "核对完成");
});

test("双来源明确的同一消息合成一个节点，正文证据保持独立", () => {
  const tree = project(
    [
      turn("one"),
      item("message", {
        id: "reply-one",
        role: "assistant",
        content: [{ type: "output_text", text: "JSONL 原始答复" }],
      }),
    ],
    [
      {
        turn_id: "one",
        item_id: "reply-one",
        item_json: JSON.stringify({
          type: "agentMessage",
          text: "SQLite 历史答复",
        }),
      },
    ],
  );
  const answers = tree.turns[0].nodes.filter((node) => node.kind === "answer");
  assert.equal(answers.length, 1);
  assert.equal(answers[0].events.length, 2);
  assert.equal(answers[0].preview, "JSONL 原始答复");
});

test("双来源会话树按共同消息或时间插入 SQLite 独有工具，不改变各自的证据位置", () => {
  const time = Date.parse("2026-11-10T00:00:00Z");
  const records = [
    turn("one"),
    item("message", {
      id: "request",
      role: "user",
      content: [{ type: "input_text", text: "执行" }],
    }),
    {
      ...item("message", {
        id: "reply",
        role: "assistant",
        content: [{ type: "output_text", text: "完成" }],
      }),
      timestamp: new Date(time + 7000).toISOString(),
    },
  ];
  const row = (type, id, ordinal) => ({
    turn_id: "one",
    item_id: id,
    rollout_ordinal: ordinal,
    item_json: JSON.stringify({ type, id }),
  });
  const tool = row("commandExecution", "command", 4);
  for (const rows of [
    [row("userMessage", "request", 1), tool, row("agentMessage", "reply", 7)],
    [{ ...tool, created_at_ms: time + 4000 }],
  ]) {
    const { nodes } = project(records, rows).turns[0];
    const active = nodes.filter((node) => node.kind !== "context");
    assert.deepEqual(
      active.map((node) => node.kind),
      ["request", "tool", "answer"],
    );
    assert.equal(
      active[1].events[0].locator.position,
      rows.length === 1 ? 1 : 2,
    );
    assert.equal(active[2].events[0].locator.position, 3);
  }
});

test("已记录的完成事件可作为轮次状态，只有SQLite的记录仍可读取", () => {
  const complete = project([
    turn("one"),
    record("event_msg", { type: "task_complete" }),
  ]);
  assert.equal(complete.turns[0].status, "已完成");
  assert.equal(
    project([turn("one"), record("event_msg", { task_complete: {} })]).turns[0]
      .status,
    "已完成",
  );
  assert.equal(
    project([turn("one"), record("event_msg", { type: "turn_aborted" })])
      .turns[0].status,
    "已中断",
  );
  const sqliteOnly = project(
    [],
    [
      {
        turn_id: "unbound",
        item_json: JSON.stringify({
          type: "agentMessage",
          text: "SQLite独有答复",
        }),
      },
    ],
  );
  assert.equal(sqliteOnly.turns.length, 1);
  assert.equal(sqliteOnly.turns[0].turnId, "unbound");
  assert.equal(sqliteOnly.turns[0].nodes[0].preview, "SQLite独有答复");
});
