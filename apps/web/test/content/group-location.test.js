import test from "node:test";
import assert from "node:assert/strict";
import { groupItems, visibleGroups } from "../../src/lib/activity-groups.ts";
import { locateRelatedGroup } from "../../src/lib/group-location.ts";
import { relatedTurnDestination } from "../../src/lib/related-turns.ts";
import { turnSummaries } from "../../src/lib/turn-summary.ts";

const activity = (id, agentThreadId) => ({
  id,
  agentThreadId,
  type: "subAgentActivity",
});
const message = (id) => ({ id, type: "agentMessage", text: "合成正文" });
const turn = (id, ...items) => ({ id, rootTurnId: "root", items });
const parent = { threadId: "parent" };
const child = { threadId: "child", parentThreadId: "parent" };
const call = activity("clicked", "child");
const parentTurn = turn("origin", activity("first", "child"), call);
const link = relatedTurnDestination(child, {
  threadId: "parent",
  turn: parentTurn,
  item: call,
  groupId: "first",
});
const locate = (...turns) => locateRelatedGroup(turnSummaries(turns), link);

const replyToParent = (id) => ({
  type: "collabAgentToolCall",
  id,
  tool: "sendMessage",
  senderThreadId: "child",
  receiverThreadIds: ["parent"],
});

function fromLifecycle(event, ...others) {
  const item = { ...activity("event", "child"), kind: "interacted", ...event };
  const first = {
    id: "root",
    items: [
      ...Array.from({ length: 23 }, (_, n) => message("progress-" + n)),
      ...others,
      item,
    ],
  };
  const group = groupItems(first.items)[23];
  return relatedTurnDestination(child, {
    ...parent,
    turn: first,
    item,
    groupId: group.id,
  });
}

test("第 24 组点击子代理事件，多次回发时按同组同一代理的共享调用定位到目标组首", () => {
  const send = {
    type: "collabAgentToolCall",
    id: "shared",
    tool: "sendInput",
    senderThreadId: "parent",
    receiverThreadIds: ["child"],
  };
  const sibling = {
    ...send,
    id: "sibling-call",
    receiverThreadIds: ["sibling"],
  };
  const destination = fromLifecycle({}, sibling, send);
  const work = turn(
    "work",
    { ...message("intro"), phase: "commentary" },
    sibling,
    replyToParent("reply-1"),
    message("gap"),
    replyToParent("reply-2"),
    send,
  );
  assert.deepEqual(locateRelatedGroup(turnSummaries([work]), destination), {
    turnId: "work",
    groupId: "reply-2",
  });
  const back = relatedTurnDestination(parent, {
    ...child,
    turn: work,
    item: work.items[4],
    groupId: "reply-2",
    previous: destination,
  });
  assert.deepEqual(back.returnTo, { turnId: "root", groupId: "sibling-call" });
});

test("根首轮第 24 组交互，多次回发时定位唯一覆盖交互时段的条目所在组", () => {
  const source = fromLifecycle({ startedAtMs: 400, completedAtMs: 401 });
  const work = turn(
    "work",
    { ...message("intro"), phase: "commentary" },
    { ...activity("one", "parent"), kind: "interacted" },
    message("progress"),
    { ...activity("two", "parent"), kind: "interacted" },
    { ...message("during"), phase: "commentary" },
    { ...activity("three", "parent"), kind: "interacted" },
    message("later"),
    { ...activity("four", "parent"), kind: "interacted" },
  );
  work.itemTimes = { during: { startedAtMs: 390, completedAtMs: 410 } };
  const find = () => locateRelatedGroup(turnSummaries([work]), source);
  assert.deepEqual(find(), { turnId: "work", groupId: "during", byTime: true });
  work.itemTimes.progress = { startedAtMs: 398, completedAtMs: 402 };
  assert.deepEqual(find(), {
    turnId: "work",
    groupId: "intro",
    fallback: true,
  });
});

test("组内空档、缺失时间和无关轮次不能当成交互证据，同组多项同时覆盖定位到组首", () => {
  const tool = (id, startedAtMs, completedAtMs) => ({
    id,
    type: "commandExecution",
    startedAtMs,
    completedAtMs,
  });
  const work = turn(
    "work",
    message("intro"),
    tool("first", 1, 3),
    tool("second", 7, 9),
  );
  const other = {
    ...turn("other", tool("irrelevant", 1, 9)),
    rootTurnId: "another",
  };
  const source = fromLifecycle({ startedAtMs: 4, completedAtMs: 5 });
  const find = (destination = source) =>
    locateRelatedGroup(turnSummaries([other, work]), destination);
  const fallback = { turnId: "work", groupId: "intro", fallback: true };
  assert.deepEqual(find(), fallback);
  work.items.push(tool("third", 3, 8), tool("fourth", 4, 6));
  assert.deepEqual(find(), { turnId: "work", groupId: "first", byTime: true });
  assert.deepEqual(find(fromLifecycle({ startedAtMs: 4 })), fallback);
  assert.deepEqual(
    find(fromLifecycle({ startedAtMs: 5, completedAtMs: 4 })),
    fallback,
  );
  assert.deepEqual(
    find(
      fromLifecycle({ kind: "completed", startedAtMs: 4, completedAtMs: 5 }),
    ),
    fallback,
  );
  work.items.push(message("event"));
  assert.deepEqual(find(), { turnId: "work", groupId: "event" });
});

test("首轮多组提及同一子代理，经独立消息返回时还原实际点击的父组", () => {
  const spawn = {
    type: "collabAgentToolCall",
    id: "spawn-call",
    tool: "spawnAgent",
    senderThreadId: "parent",
    receiverThreadIds: ["child"],
  };
  const wait = { ...spawn, id: "wait-call", tool: "wait" };
  const firstTurn = {
    id: "first-turn",
    rootTurnId: null,
    items: [
      message("intro"),
      activity("worker-start", "child"),
      spawn,
      message("progress"),
      wait,
    ],
  };
  const reply = {
    type: "collabAgentToolCall",
    id: "child-reply",
    tool: "sendMessage",
    senderThreadId: "child",
    receiverThreadIds: ["parent"],
  };
  const work = {
    ...turn("work", message("context"), reply),
    rootTurnId: firstTurn.id,
  };
  for (const [item, groupId] of [
    [spawn, "worker-start"],
    [wait, "wait-call"],
  ]) {
    const previous = relatedTurnDestination(child, {
      ...parent,
      turn: firstTurn,
      item,
      groupId,
    });
    assert.deepEqual(locateRelatedGroup(turnSummaries([work]), previous), {
      turnId: "work",
      groupId: reply.id,
    });
    const back = relatedTurnDestination(parent, {
      ...child,
      turn: work,
      item: reply,
      groupId: reply.id,
      previous,
    });
    assert.deepEqual(locateRelatedGroup(turnSummaries([firstTurn]), back), {
      turnId: firstTurn.id,
      groupId,
    });
  }
});

test("同一根轮次里另点一次代理调用时，按本次点击定位，避免返回旧组", () => {
  const other = activity("second-call", "child");
  const parentWithTwo = {
    ...parentTurn,
    items: [...parentTurn.items, message("gap"), other],
  };
  const back = relatedTurnDestination(parent, {
    ...child,
    turn: turn("work", activity("second-call", "parent")),
    previous: link,
    item: activity("second-call", "parent"),
    groupId: "second-call",
  });
  assert.deepEqual(locateRelatedGroup(turnSummaries([parentWithTwo]), back), {
    turnId: "origin",
    groupId: "second-call",
  });
});

test("来自其他子代理的同名条目不覆盖来路，跨根轮次时不复用来路", () => {
  const reply = activity("reply", "parent");
  const other = activity("reply", "sibling");
  const parentWithSibling = {
    ...parentTurn,
    items: [...parentTurn.items, message("gap"), other],
  };
  const source = {
    ...child,
    turn: turn("work", reply),
    item: reply,
    groupId: reply.id,
    previous: link,
  };
  const back = relatedTurnDestination(parent, source);
  assert.deepEqual(
    locateRelatedGroup(turnSummaries([parentWithSibling]), back),
    {
      turnId: "origin",
      groupId: "first",
    },
  );
  const another = relatedTurnDestination(parent, {
    ...source,
    turn: { ...source.turn, rootTurnId: "another-root" },
  });
  assert.equal(another.rootTurnId, "another-root");
  assert.equal(another.returnTo, undefined);
});

test("组 ID 锚定首项，筛选首项、定位组内第二条及返回父线程均保留组首", () => {
  const [filtered] = visibleGroups(groupItems(parentTurn.items), {
    items: [call],
  });
  assert.equal(filtered.id, "first");
  assert.equal(link.source.groupId, "first");
  const childTurn = turn(
    "work",
    message("intro"),
    activity("start", "parent"),
    call,
  );
  assert.deepEqual(locate(childTurn), { turnId: "work", groupId: "start" });
  const back = relatedTurnDestination(parent, {
    ...child,
    turn: childTurn,
    previous: link,
    groupId: "start",
  });
  assert.equal(back.rootTurnId, "root");
  assert.deepEqual(locateRelatedGroup(turnSummaries([parentTurn]), back), {
    turnId: "origin",
    groupId: "first",
  });
});

test("组 ID 优先于线程引用，隔离其他根轮次并跨匹配轮次定位", () => {
  const other = { ...turn("other", call), rootTurnId: "not-root" };
  const rows = [
    other,
    turn("a", activity("peer", "parent")),
    turn("b", message("intro"), activity("first", "parent")),
  ];
  assert.deepEqual(locate(...rows), { turnId: "b", groupId: "first" });
  assert.equal(locate(other), undefined);
  assert.equal(locate(turn("empty")), undefined);
});

test("从独立子会话跳转父会话时按唯一的代理活动组定位，多个引用不猜测", () => {
  const back = relatedTurnDestination(parent, {
    ...child,
    turn: turn("work", message("output")),
    groupId: "output",
  });
  const root = turn(
    "parent-turn",
    message("request"),
    activity("a", "child"),
    activity("b", "child"),
  );
  assert.deepEqual(locateRelatedGroup(turnSummaries([root]), back), {
    turnId: "parent-turn",
    groupId: "a",
  });
  const ambiguous = turn("extra", activity("c", "child"));
  assert.deepEqual(locateRelatedGroup(turnSummaries([root, ambiguous]), back), {
    turnId: "parent-turn",
    groupId: "request",
    fallback: true,
  });
});

test("缺失或重复的目标从首个有活动的匹配轮次第一组开始并提示", () => {
  const first = turn("one", message("intro"), call);
  assert.deepEqual(locate(turn("empty"), first, turn("two", call)), {
    turnId: "one",
    groupId: "intro",
    fallback: true,
  });
  assert.deepEqual(locate(turn("one", message("hello"))), {
    turnId: "one",
    groupId: "hello",
    fallback: true,
  });
});
