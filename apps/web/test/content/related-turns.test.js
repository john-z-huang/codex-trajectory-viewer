import assert from "node:assert/strict";
import test from "node:test";
import {
  relatedTurnDestination,
  rootTurnId,
} from "../../src/lib/related-turns.ts";
import { turnSummaries } from "../../src/lib/turn-summary.ts";

const source = { threadId: "parent", turn: { id: "turn-1" } };
const target = { threadId: "worker", parentThreadId: "parent" };
const item = {
  type: "collabAgentToolCall",
  tool: "sendInput",
  senderThreadId: "parent",
  receiverThreadIds: ["worker"],
};

test("子代理按根轮次关联，消息、客户端 ID、时间和列表顺序都不参与匹配", () => {
  const destination = relatedTurnDestination(target, { ...source, item });
  assert.deepEqual(destination, { rootTurnId: "turn-1" });
  assert.deepEqual(relatedTurnDestination(target, source), destination);
  const turns = [
    { id: "first", rootTurnId: "turn-1" },
    { id: "second", rootTurnId: "turn-10", clientTurnId: "turn-1" },
    { id: "third", rootTurnId: "turn-1" },
    { id: "unknown", startedAt: 1, items: [{ text: "turn-1" }] },
  ];
  const summaries = turnSummaries(
    turns.map((turn) => ({ items: [], ...turn })),
    false,
    destination.rootTurnId,
  );
  assert.deepEqual(
    summaries.map((s) => [s.turn.id, s.number]),
    [
      ["first", "第 1 轮"],
      ["third", "第 3 轮"],
    ],
  );
  assert.equal(rootTurnId({ id: "old", rootTurnId: null }), "old");
  assert.equal(rootTurnId({ id: "turn-1", rootTurnId: "another" }), "another");
});

test("有更早的根轮次时沿用工作链，代理生命周期和派生记录都可定位", () => {
  const nested = { ...source, turn: { id: "middle", rootTurnId: "original" } };
  const worker = { threadId: "worker" };
  const activity = {
    type: "subAgentActivity",
    agentThreadId: "worker",
    kind: "started",
  };
  for (const origin of [activity, { ...item, tool: "spawnAgent" }])
    assert.deepEqual(
      relatedTurnDestination(worker, { ...nested, item: origin }),
      {
        rootTurnId: "original",
      },
    );
});

test("反向、冲突、非子代理和 Guardian 链接不带子代理轮次条件", () => {
  for (const session of [
    { ...target, guardian: true },
    { ...target, agent: { conflict: true } },
    { ...target, parentThreadId: "another" },
    { threadId: "other" },
  ])
    assert.equal(
      relatedTurnDestination(session, { ...source, item }),
      undefined,
    );
  assert.equal(
    relatedTurnDestination(
      { threadId: "other" },
      {
        ...source,
        item: { ...item, tool: "spawnAgent" },
      },
    ),
    undefined,
  );
  assert.equal(
    relatedTurnDestination(
      { threadId: "parent" },
      {
        ...source,
        item,
        threadId: "worker",
      },
    ),
    undefined,
  );
});
