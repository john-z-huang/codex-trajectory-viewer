import assert from "node:assert/strict";
import test from "node:test";
import { parseRolloutText } from "../../src/lib/rollout.ts";
import { buildSessionEvidence } from "../../src/components/session-evidence/model.ts";
import { buildTaskTree } from "../../src/components/session-tree/model.ts";

const event = (type, fields = {}) => ({
  type: "event_msg",
  payload: { type, ...fields },
});
const response = (type, fields) => ({
  type: "response_item",
  payload: { type, ...fields },
});
function nodes(records, rows = []) {
  const entries = parseRolloutText(
    [{ type: "turn_context", payload: { turn_id: "one" } }, ...records]
      .map(JSON.stringify)
      .join("\n"),
  );
  return buildTaskTree(
    buildSessionEvidence({
      entries,
      sources: [
        {
          database: "thread_history_1.sqlite",
          tables: [{ table: "thread_items", rows }],
        },
      ],
      rolloutComplete: true,
      historyComplete: true,
    }),
  ).turns.flatMap((turn) => turn.nodes);
}

test("项目完成和 exec/工具结果合并，保留三份原始证据", () => {
  const result = nodes([
    response("function_call", {
      call_id: "exec-one",
      name: "exec",
      arguments: "{}",
    }),
    response("function_call_output", { call_id: "exec-one", output: "ok" }),
    event("item_completed", {
      turn_id: "one",
      item: {
        type: "CommandExecution",
        id: "exec-one",
        aggregated_output: "ok",
      },
    }),
  ]);
  const tool = result.find((node) => node.kind === "tool");
  assert.equal(tool.events.length, 3);
  assert.ok(tool.events.some((event) => event.entry.title === "项目完成"));
  assert.match(tool.preview, /执行已结束 · 状态未记录/);
  assert.equal(result.filter((node) => node.title === "项目完成").length, 0);
});

test("keyed项目开始/完成、正文和SQLite同一条目整合为一个答复节点", () => {
  const result = nodes(
    [
      event("item_started", { item: { type: "AgentMessage", id: "reply" } }),
      response("message", {
        id: "reply",
        role: "assistant",
        content: [{ type: "output_text", text: "完成答复" }],
      }),
      {
        type: "event_msg",
        payload: {
          item_completed: { item: { type: "AgentMessage", id: "reply" } },
        },
      },
    ],
    [
      {
        turn_id: "one",
        item_id: "reply",
        item_json: JSON.stringify({ type: "agentMessage", text: "SQLite答复" }),
      },
    ],
  );
  const combined = result.find((node) => node.events.length === 4);
  assert.ok(combined);
  assert.equal(combined.kind, "answer");
  assert.equal(combined.preview, "完成答复");
});

test("其他具有call_id的开始/完成记录也合并，任务完成属于轮次边界", () => {
  const result = nodes([
    event("patch_apply_begin", { call_id: "patch" }),
    event("patch_apply_end", { call_id: "patch", success: true }),
    event("agent_message", { message: "完成修改" }),
    event("task_complete", { turn_id: "one", last_agent_message: "完成修改" }),
  ]);
  assert.equal(result.filter((node) => node.events.length === 2).length, 1);
  assert.equal(result.find((node) => node.kind === "answer").events.length, 1);
});

test("重复ID、无ID和跨轮次不强行合并，所有记录都保留", () => {
  const result = nodes([
    event("item_started", { item: { id: "duplicate" } }),
    event("item_started", { item: { id: "duplicate" } }),
    event("item_completed", { item: { id: "duplicate" } }),
    event("item_completed", { item: {} }),
    response("message", { id: "other-turn", role: "assistant", content: [] }),
    { type: "turn_context", payload: { turn_id: "two" } },
    event("item_completed", { item: { id: "other-turn" } }),
  ]);
  assert.ok(result.every((node) => node.events.length === 1));
  assert.equal(result.flatMap((node) => node.events).length, 8);
});

test("hook_completed 使用run.id合并，兼容keyed事件且不混入其他运行", () => {
  const result = nodes([
    event("hook_started", { run: { id: "hook-one", status: "running" } }),
    {
      type: "event_msg",
      payload: {
        hook_completed: { run: { id: "hook-one", status: "completed" } },
      },
    },
    event("hook_completed", { run: { id: "hook-two", status: "completed" } }),
  ]);
  assert.equal(result.filter((node) => node.events.length === 2).length, 1);
  assert.equal(result.flatMap((node) => node.events).length, 4);
});

for (const type of [
  "task_complete",
  "task_completed",
  "turn_complete",
  "turn_completed",
]) {
  test(`${type} 与最终答复分别保留在轮次与活动中`, () => {
    const result = nodes([
      event("agent_message", { message: "done" }),
      event(type, { turn_id: "one", last_agent_message: "done" }),
    ]);
    assert.equal(
      result.find((node) => node.kind === "answer").events.length,
      1,
    );
  });
}

test("raw_response_completed和无唯一运行ID的完成通知保留独立记录", () => {
  const result = nodes([
    event("raw_response_completed", { response_id: "response-one" }),
    event("auth_recovery_started", { provider: "provider" }),
    event("auth_recovery_completed", { provider: "provider" }),
    event("mcp_startup_complete", { ready: ["server"] }),
    event("shutdown_complete"),
  ]);
  assert.ok(result.every((node) => node.events.length === 1));
  assert.equal(result.length, 6);
});

test("重复hook run.id不合并，SQLite跨轮次子代理completed也不错误关联", () => {
  const result = nodes([
    event("hook_started", { run: { id: "duplicate" } }),
    event("hook_started", { run: { id: "duplicate" } }),
    event("hook_completed", { run: { id: "duplicate" } }),
  ]);
  assert.ok(result.every((node) => node.events.length === 1));
  const entries = [];
  const rows = ["started", "completed"].map((kind, index) => ({
    turn_id: `unbound-${index}`,
    item_json: JSON.stringify({
      type: "subAgentActivity",
      kind,
      agentThreadId: "child",
    }),
  }));
  const tree = buildTaskTree(
    buildSessionEvidence({
      entries,
      sources: [
        {
          database: "thread_history_1.sqlite",
          tables: [{ table: "thread_items", rows }],
        },
      ],
      rolloutComplete: true,
      historyComplete: true,
    }),
  );
  assert.equal(tree.turns.length, 2);
  assert.ok(tree.turns.every((turn) => turn.nodes.length === 1));
});
