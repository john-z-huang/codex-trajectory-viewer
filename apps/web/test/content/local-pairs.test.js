import assert from "node:assert/strict";
import { test } from "node:test";
import { pairedTurn } from "../../src/lib/local-pairs.ts";
import { filtered } from "../../src/lib/history.ts";
function row(sequence, event, call_id, extra = {}) {
  return {
    type: "localHistory",
    id: "r" + sequence,
    threadId: "thread",
    turnId: "turn",
    recordType: "event_msg",
    sequence,
    event,
    raw: { payload: { type: event, call_id, ...extra } },
  };
}
test("并发调用按开始位置合并，结束内容可检索，原始数据不变", () => {
  const a = row(1, "custom_tool_call", "a"),
    b = row(2, "custom_tool_call", "b"),
    other = { type: "plan", id: "p" };
  const endB = row(4, "custom_tool_call_output", "b"),
    endA = row(5, "custom_tool_call_output", "a", { output: "唯一结果" });
  const turn = { id: "turn", items: [a, b, other, endB, endA] };
  const view = pairedTurn(turn);
  assert.deepEqual(
    view.items.map((i) => i.id),
    ["r1", "r2", "p"],
  );
  assert.equal(view.items[0].localEnd, endA);
  assert.equal(view.items[1].localEnd, endB);
  assert.equal(
    filtered([view], "唯一结果", "localHistory")[0].items[0].id,
    "r1",
  );
  assert.equal(turn.items.length, 5);
  assert.equal(a.localEnd, undefined);
});
test("配对覆盖轮次、中断、工具搜索、嵌套条目和命令", () => {
  for (const [begin, end, key, extra] of [
    ["task_started", "task_complete"],
    ["task_started", "turn_aborted"],
    ["tool_search_call", "tool_search_output", "c"],
    ["function_call", "function_call_output", "c"],
    ["item_started", "item_completed", null, { item: { id: "i" } }],
    ["exec_command_begin", "exec_command_end", "c"],
  ]) {
    const items = [row(1, begin, key, extra), row(2, end, key, extra)];
    const result = pairedTurn({ items });
    assert.equal(result.items.length, 1, begin);
    assert.equal(result.items[0].localEnd, items[1]);
  }
});
test("同名但无 ID、跨线程或轮次、顺序反转和多义记录均独立保留", () => {
  const a = row(1, "function_call", "a"),
    b = row(2, "function_call_output", "a");
  for (const items of [
    [a],
    [b],
    [a, { ...b, turnId: "other" }],
    [a, { ...b, threadId: "other" }],
    [a, { ...b, sequence: 0 }],
    [a, b, { ...b, id: "duplicate" }],
    [a, row(2, "custom_tool_call_output", "a")],
    [row(1, "exec_command_begin"), row(2, "exec_command_end")],
  ]) {
    assert.deepEqual(pairedTurn({ items }).items, items);
  }
});
test("官方条目关联原文与独立记录可配对，保留官方原值", () => {
  const official = { type: "commandExecution", id: "cmd" };
  const start = row(1, "exec_command_begin", "cmd"),
    end = row(2, "exec_command_end", "cmd", { output: "结束证据" });
  const result = pairedTurn({
    id: "turn",
    items: [official],
    matchedRecords: { cmd: [start, end] },
  });
  assert.equal(result.items[0], official);
  assert.equal(result.matchedRecords.cmd.length, 1);
  assert.equal(result.matchedRecords.cmd[0].localEnd, end);
  assert.equal(filtered([result], "结束证据", "").length, 1);
  const split = pairedTurn({
    items: [start, official],
    matchedRecords: { cmd: [end] },
  });
  assert.equal(split.items[0].localEnd, end);
  assert.deepEqual(split.matchedRecords.cmd, []);
});
