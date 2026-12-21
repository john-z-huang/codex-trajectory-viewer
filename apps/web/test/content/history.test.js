import test from "node:test";
import assert from "node:assert/strict";
import { timing, withTimes, prepend, filtered } from "../../src/lib/history.ts";

const command = (startedAtMs, completedAtMs) => ({
  id: "cmd",
  type: "commandExecution",
  startedAtMs,
  completedAtMs,
});
test("代理活动支持按中文类型和协议值查找，代理协作仍单独筛选", () => {
  const agent = { id: "one", type: "subAgentActivity", kind: "interacted" };
  const other = { id: "two", type: "subAgentActivity", kind: "completed" };
  const tool = { id: "call", type: "collabAgentToolCall", prompt: "交互" };
  const turns = [{ id: "turn", items: [agent, tool, other] }];
  for (const query of ["交互", "INTERACTED"]) {
    assert.deepEqual(filtered(turns, query, agent.type)[0].items, [agent]);
  }
  assert.deepEqual(filtered(turns, "代理活动", "")[0].items, [agent, other]);
  assert.deepEqual(filtered(turns, "交互", tool.type)[0].items, [tool]);
});

test("三路工具重叠时不重复计算并行时间，端点相接和零长活动不增加并发", () => {
  const stats = timing([
    command(0, 100),
    command(20, 80),
    command(50, 150),
    command(150, 170),
    command(160, 160),
  ]);
  assert.equal(stats.total, 280);
  assert.equal(stats.busy, 170);
  assert.equal(stats.peak, 3);
  assert.equal(stats.parallel, 80);
  assert.deepEqual(stats.ranges, [{ start: 20, end: 100 }]);
  assert.equal(timing([command(0, 10), command(10, 15)]).parallel, 0);
});
test("缺失或倒序时间不补零，条目保持协议原值", () => {
  const item = command(null, null);
  const timed = withTimes(
    { itemTimes: { cmd: { startedAtMs: 5, completedAtMs: 10 } } },
    item,
  );
  assert.equal(item.startedAtMs, null);
  assert.equal(timing([timed]).total, 5);
  const partial = timing([timed, command(10, 1)]);
  assert.equal(partial.busy, null);
  assert.equal(partial.parallel, null);
  assert.equal(partial.peak, null);
  assert.equal(timing([item]).total, null);
});
test("跨页去重，禁止混合不同线程和修订，未知活动支持搜索", () => {
  const page = {
    thread: { id: "one" },
    itemsRevision: "v1",
    turns: [{ id: "b", items: [] }],
  };
  const older = {
    ...page,
    nextCursor: "cursor",
    turns: [
      { id: "a", items: [{ type: "unknown", evidence: "needle" }] },
      ...page.turns,
    ],
  };
  const merged = prepend(page, older, new Set());
  assert.deepEqual(
    merged.turns.map((t) => t.id),
    ["a", "b"],
  );
  assert.equal(filtered(merged.turns, "Needle", "unknown")[0].id, "a");
  assert.throws(() => prepend(page, older, new Set(["cursor"])), /游标/);
  assert.throws(
    () => prepend(page, { ...older, thread: { id: "two" } }, new Set()),
    /变化/,
  );
  assert.throws(
    () => prepend(page, { ...older, itemsRevision: "v2" }, new Set()),
    /变化/,
  );
});
