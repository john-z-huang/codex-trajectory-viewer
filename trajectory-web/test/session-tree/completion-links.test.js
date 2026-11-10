import assert from "node:assert/strict";
import test from "node:test";
import { parseRolloutText } from "../../src/lib/rollout.ts";
import { buildUnifiedTimeline } from "../../src/components/unified-timeline/model.ts";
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
    buildUnifiedTimeline({
      entries,
      sources: [
        {
          database: "thread_history_1.sqlite",
          tables: [{ table: "thread_items", rows }],
        },
      ],
      rolloutComplete: true,
      historyComplete: true,
    }).groups,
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
  assert.match(tool.preview, /已完成/);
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

test("其他具有call_id的开始/完成记录也合并，任务完成与唯一最终答复关联", () => {
  const result = nodes([
    event("patch_apply_begin", { call_id: "patch" }),
    event("patch_apply_end", { call_id: "patch", success: true }),
    event("agent_message", { message: "完成修改" }),
    event("task_complete", { turn_id: "one", last_agent_message: "完成修改" }),
  ]);
  assert.equal(result.filter((node) => node.events.length === 2).length, 2);
  assert.equal(result.find((node) => node.kind === "answer").events.length, 2);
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
