import assert from "node:assert/strict";
import test from "node:test";
import { parseRolloutText } from "../../src/lib/rollout.ts";
import { buildSessionEvidence } from "../../src/components/session-evidence/model.ts";

function entries(records) {
  return parseRolloutText(
    records
      .map((record) =>
        typeof record === "string" ? record : JSON.stringify(record),
      )
      .join("\n"),
  );
}
function jsonl(type, payload, timestamp = "2026-01-01T00:00:00Z") {
  return { type, payload, timestamp };
}
function sources(tables) {
  return [{ database: "thread_history_1.sqlite", available: true, tables }];
}
function timeline(records, supplement = []) {
  return buildSessionEvidence({
    entries: entries(records),
    sources: supplement,
    rolloutComplete: true,
    historyComplete: true,
  });
}
function allEvents(result) {
  return result.groups.flatMap((group) => group.events);
}

test("按 JSONL 轮次顺序归组，轮内时间排序且工具调用先于时钟倒退的结果", () => {
  const result = timeline([
    jsonl("session_meta", { id: "session" }),
    jsonl("turn_context", { turn_id: "turn-1" }),
    jsonl(
      "response_item",
      {
        type: "function_call",
        call_id: "call-1",
        name: "shell",
        arguments: "{}",
      },
      "2026-01-01T00:00:05Z",
    ),
    jsonl(
      "response_item",
      { type: "function_call_output", call_id: "call-1", output: "done" },
      "2026-01-01T00:00:01Z",
    ),
    jsonl(
      "event_msg",
      { type: "agent_message", message: "answer" },
      "2026-01-01T00:00:08Z",
    ),
    jsonl("turn_context", { turn_id: "turn-2" }, "2025-01-01T00:00:00Z"),
  ]);
  assert.deepEqual(
    result.groups.map((group) => group.turnId),
    [null, "turn-1", "turn-2"],
  );
  const tools = result.groups[1].events.filter((event) =>
    event.entry.kind.startsWith("tool-"),
  );
  assert.deepEqual(
    tools.map((event) => event.entry.kind),
    ["tool-call", "tool-result"],
  );
  assert.equal(tools[1].relations[0].targetId, tools[0].id);
  assert.match(tools[1].relations[0].label, /call_id: call-1/);
});

test("SQLite 同轮历史、轮次摘要与明确 item_id 对应记录合并展示但保留独立来源", () => {
  const supplement = sources([
    {
      table: "thread_turns",
      available: true,
      rows: [{ turn_id: "turn-1", status: "completed" }],
    },
    {
      table: "thread_items",
      available: true,
      rows: [
        {
          turn_id: "turn-1",
          item_id: "item-1",
          item_json: JSON.stringify({
            type: "agentMessage",
            text: "SQLite answer",
          }),
          created_at_ms: Date.parse("2026-01-01T00:00:04Z"),
        },
      ],
    },
  ]);
  const result = timeline(
    [
      jsonl("turn_context", { turn_id: "turn-1" }),
      jsonl("response_item", {
        type: "message",
        role: "assistant",
        id: "item-1",
        content: [{ type: "output_text", text: "JSONL answer" }],
      }),
    ],
    supplement,
  );
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].events.length, 4);
  const sqliteItem = result.groups[0].events.find(
    (event) => event.source === "sqlite" && event.entry.kind === "assistant",
  );
  const originalItem = result.groups[0].events.find(
    (event) => event.source === "jsonl" && event.entry.kind === "assistant",
  );
  assert.equal(sqliteItem.relations[0].targetId, originalItem.id);
  assert.equal(sqliteItem.entry.rawValue.item_id, "item-1");
  assert.match(originalItem.entry.raw, /JSONL answer/);
});

test("无明确 turn_id 的 SQLite 不凭时间猜测归组，未知和损坏 JSONL 均保留", () => {
  const result = timeline(
    [
      jsonl("event_msg", { type: "user_message", message: "question" }),
      "{broken",
      jsonl("future_event", { anything: true }, null),
    ],
    sources([
      {
        table: "thread_items",
        available: true,
        rows: [
          {
            item_id: "unbound",
            item_json: "broken",
            created_at_ms: 1767225600000,
          },
        ],
      },
    ]),
  );
  assert.equal(result.groups.length, 2);
  assert.match(result.groups[1].title, /未关联/);
  assert.equal(allEvents(result).length, 4);
  const broken = allEvents(result).find(
    (event) => event.entry.kind === "invalid",
  );
  assert.equal(broken.timestamp, null);
  assert.equal(broken.entry.raw, "{broken");
  assert.match(result.groups[1].events[0].entry.warning, /JSON 格式损坏/);
});

test("重复调用和重复项目 ID 保留全部记录并拒绝不明确连线", () => {
  const result = timeline(
    [
      jsonl("turn_context", { turn_id: "turn-1" }),
      jsonl("response_item", {
        type: "function_call",
        call_id: "duplicate",
        id: "same-item",
        name: "one",
      }),
      jsonl("response_item", {
        type: "function_call",
        call_id: "duplicate",
        id: "same-item",
        name: "two",
      }),
      jsonl("response_item", {
        type: "function_call_output",
        call_id: "duplicate",
        output: "ambiguous",
      }),
    ],
    sources([
      {
        table: "thread_items",
        available: true,
        rows: [{ turn_id: "turn-1", item_id: "same-item", item_json: "{}" }],
      },
    ]),
  );
  assert.equal(allEvents(result).length, 5);
  assert.equal(new Set(allEvents(result).map((event) => event.id)).size, 5);
  assert.equal(allEvents(result).flatMap((event) => event.relations).length, 0);
  assert.ok(result.warnings.some((warning) => warning.includes("多个调用")));
  assert.ok(
    result.warnings.some((warning) =>
      warning.includes("item_id same-item 不唯一"),
    ),
  );
});

test("加载更多后补齐跨页工具关系，已存在事件 ID 不变", () => {
  const records = [
    jsonl("turn_context", { turn_id: "turn-1" }),
    jsonl("response_item", {
      type: "function_call",
      call_id: "cross-page",
      name: "shell",
    }),
    jsonl("response_item", {
      type: "function_call_output",
      call_id: "cross-page",
      output: "done",
    }),
  ];
  const partial = buildSessionEvidence({
    entries: entries(records.slice(0, 2)),
    sources: [],
    rolloutComplete: false,
    historyComplete: true,
  });
  const complete = timeline(records);
  assert.match(partial.warnings[0], /已加载记录/);
  assert.deepEqual(
    allEvents(complete)
      .slice(0, 2)
      .map((event) => event.id),
    allEvents(partial).map((event) => event.id),
  );
  assert.equal(
    allEvents(complete)[2].relations[0].targetId,
    allEvents(partial)[1].id,
  );
});

test("user_message 与 response_item 的重复用户投影不多建一轮，不同内容形成下一轮", () => {
  const result = timeline([
    jsonl("event_msg", { user_message: { message: "first" } }),
    jsonl("response_item", {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: "first" }],
    }),
    jsonl("event_msg", { type: "user_message", message: "second" }),
    jsonl("turn_context", { turn_id: "turn-2" }),
  ]);
  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[0].events.length, 2);
  assert.equal(result.groups[1].turnId, "turn-2");
  assert.equal(result.groups[1].events[0].turnId, "turn-2");
});

test("缺失时间保持原始槽位，跨轮同名 call_id 不建立因果关系", () => {
  const result = timeline([
    jsonl("turn_context", { turn_id: "turn-1" }, null),
    jsonl("response_item", {
      type: "function_call",
      call_id: "same",
      name: "shell",
    }),
    jsonl("turn_context", { turn_id: "turn-2" }, null),
    jsonl("response_item", {
      type: "function_call_output",
      call_id: "same",
      output: "unmatched",
    }),
  ]);
  assert.equal(result.groups[1].events[0].timestamp, null);
  assert.equal(result.groups[1].events[0].entry.lineNumber, 3);
  assert.equal(result.groups[1].events[1].relations.length, 0);
  assert.match(result.warnings[0], /尚未找到/);
});

test("缺少完成事件时新用户消息先独立分轮，再由后续 turn_context 补齐 ID", () => {
  const result = timeline([
    jsonl("turn_context", { turn_id: "turn-1" }),
    jsonl("event_msg", { type: "user_message", message: "first" }),
    jsonl("event_msg", { type: "agent_message", message: "answer" }),
    jsonl("event_msg", { type: "user_message", message: "second" }),
    jsonl("turn_context", { turn_id: "turn-2" }),
    jsonl("response_item", {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: "second" }],
    }),
  ]);
  assert.deepEqual(
    result.groups.map((group) => group.turnId),
    ["turn-1", "turn-2"],
  );
  assert.equal(result.groups[1].events.length, 3);
  assert.ok(
    result.groups[1].events.every((event) => event.turnId === "turn-2"),
  );
});

test("同来源缺少调用时，仅通过同轮唯一 call_id 连接跨来源的工具结果", () => {
  const result = timeline(
    [
      jsonl("turn_context", { turn_id: "turn-1" }),
      jsonl("response_item", {
        type: "function_call",
        call_id: "cross-source",
        name: "shell",
      }),
    ],
    sources([
      {
        table: "thread_items",
        available: true,
        rows: [
          {
            turn_id: "turn-1",
            item_id: "output",
            item_json: JSON.stringify({
              type: "functionCallOutput",
              callId: "cross-source",
              output: "done",
            }),
          },
        ],
      },
    ]),
  );
  const call = allEvents(result).find(
    (event) => event.entry.kind === "tool-call",
  );
  const output = allEvents(result).find((event) => event.source === "sqlite");
  assert.equal(output.relations[0].targetId, call.id);
  assert.match(output.relations[0].label, /call_id: cross-source/);
});

test("SQLite 缺库或 schema 漂移显示来源状态，仍完整保留可用 JSONL", () => {
  const record = jsonl("event_msg", {
    type: "user_message",
    message: "available rollout",
  });
  const result = timeline(
    [record],
    [
      {
        database: "state_5.sqlite",
        available: false,
        tables: [],
        error: "database missing",
      },
      {
        database: "thread_history_1.sqlite",
        available: true,
        tables: [
          {
            table: "thread_items",
            available: false,
            rows: [],
            reason: "turn_id missing",
          },
        ],
      },
    ],
  );
  assert.equal(allEvents(result).length, 1);
  assert.ok(
    result.warnings.some((warning) =>
      warning.includes("state_5.sqlite 不可用：database missing"),
    ),
  );
  assert.ok(
    result.warnings.some((warning) =>
      warning.includes(
        "thread_history_1.sqlite / thread_items：turn_id missing",
      ),
    ),
  );
  assert.ok(
    timeline([record]).warnings.some((warning) =>
      warning.includes("SQLite 补充信息不可用"),
    ),
  );
});
