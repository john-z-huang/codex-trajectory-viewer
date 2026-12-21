import test from "node:test";
import assert from "node:assert/strict";
import { groupItems, visibleGroups } from "../../src/lib/activity-groups.ts";
import { filtered } from "../../src/lib/history.ts";
import { turnSummaries } from "../../src/lib/turn-summary.ts";

const item = (id, type, extra) => ({ id, type, ...extra });
const ids = (groups) => groups.map((g) => g.items.map((i) => i.id));

test("同轮相邻工作成组，失败保留原位，消息、审查、压缩和未知条目隔开活动", () => {
  const items = [
    item("a", "userMessage"),
    item("b", "reasoning"),
    item("c", "plan"),
    item("d", "commandExecution"),
    item("e", "mcpToolCall", { status: "failed" }),
    item("f", "fileChange"),
    item("g", "collabAgentToolCall", { receiverThreadIds: ["child"] }),
    item("h", "subAgentActivity", { agentThreadId: "child" }),
    item("i", "enteredReviewMode"),
    item("j", "exitedReviewMode"),
    item("k", "contextCompaction"),
    item("l", "futureActivity"),
    item("m", "futureActivity"),
    item("n", "agentMessage", { phase: "final_answer" }),
  ];
  const groups = visibleGroups(groupItems(items), { items });
  assert.deepEqual(ids(groups), [
    ["a"],
    ["b", "c"],
    ["d", "e", "f"],
    ["g", "h"],
    ["i"],
    ["j"],
    ["k"],
    ["l"],
    ["m"],
    ["n"],
  ]);
  assert.deepEqual(
    groups.flatMap((g) => g.items),
    items,
  );
  assert.equal(groups[2].failed, 1);
  assert.equal(groups[3].items[1].agentThreadId, "child");
  assert.equal(groups[7].title, "futureActivity");
  assert.equal(groups.at(-1).title, "最终答复");
  assert.deepEqual(groupItems([]), []);
});

test("协议中的助手消息阶段分别展示，缺失阶段时不推断最终答复", () => {
  const phases = ["commentary", "partial_answer", "final_answer", null];
  const items = phases.map((phase, i) =>
    item(String(i), "agentMessage", { phase }),
  );
  assert.deepEqual(
    groupItems(items).map((g) => g.title),
    ["进度说明", "部分答复", "最终答复", "助手消息"],
  );
});

test("筛选不跨消息合并工具，组号和整组数量保留，统计仅计算匹配项", () => {
  const turn = {
    id: "one",
    items: [
      item("a", "userMessage"),
      item("b", "fileChange", { status: "failed" }),
      item("c", "commandExecution"),
      item("d", "agentMessage", { phase: "commentary" }),
      item("e", "commandExecution"),
    ],
  };
  const [summary, next] = turnSummaries(
    [
      turn,
      {
        id: "two",
        items: [item("c", "commandExecution")],
      },
    ],
    true,
  );
  const [matching] = filtered([turn], "", "commandExecution");
  const groups = visibleGroups(summary.groups, matching);
  assert.deepEqual(ids(groups), [["c"], ["e"]]);
  assert.deepEqual(
    groups.map((g) => [g.number, g.total]),
    [
      [2, 2],
      [4, 1],
    ],
  );
  assert.equal(groups[0].failed, 0);
  assert.deepEqual([...groups[0].counts], [["命令执行", 1]]);
  assert.equal(summary.failed, 1);
  assert.equal(next.groups[0].number, 1);
  assert.deepEqual(ids(visibleGroups(summary.groups, turn)), [
    ["a"],
    ["b", "c"],
    ["d"],
    ["e"],
  ]);
});

test("组跨度按最早开始到最晚结束计算，兼容分页时间并拒绝缺失或反向区间", () => {
  const items = [
    item("a", "commandExecution", { startedAtMs: 50, completedAtMs: 150 }),
    item("b", "mcpToolCall", { durationMs: 100 }),
  ];
  const groups = groupItems(items);
  const span = (b) =>
    visibleGroups(groups, { items, itemTimes: { b } })[0].spanMs;
  assert.equal(span({ startedAtMs: 0, completedAtMs: 100 }), 150);
  assert.equal(span({ startedAtMs: 0, completedAtMs: 300 }), 300);
  assert.equal(span({ startedAtMs: 40, completedAtMs: 20 }), null);
  assert.equal(span(undefined), null);
});
