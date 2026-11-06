import test from "node:test";
import assert from "node:assert/strict";
import { classifyJsonlLine } from "../../../trajectory-server/server-dist/analysis/conversation/index.js";
import { projectRolloutLines } from "../../../trajectory-web/src/lib/rollout.ts";
import {
  JSONL_RECORD_TYPES,
  recordFilterType,
} from "../../../trajectory-web/src/lib/conversation-types.ts";
import { SQLITE_ITEM_TYPES } from "../../../trajectory-web/src/lib/sqlite-history.ts";
import {
  jsonlFilterTypes,
  sqliteFilterTypes,
} from "../../../trajectory-mcp/dist/trajectory/index.js";

function treeKeys(tree) {
  return tree.flatMap((option) => [
    option.value,
    ...treeKeys(option.children ?? []),
  ]);
}

test("MCP公开筛选枚举与Web类型树保持一致", () => {
  assert.deepEqual(
    [...jsonlFilterTypes].sort(),
    treeKeys(JSONL_RECORD_TYPES).sort(),
  );
  assert.deepEqual(
    [...sqliteFilterTypes].sort(),
    treeKeys(SQLITE_ITEM_TYPES).sort(),
  );
});

const events = [
  "token_usage_record",
  "token_count",
  "reasoning",
  "agent_reasoning",
  "agent_reasoning_raw_content",
  "agent_reasoning_section_break",
  "task_started",
  "turn_started",
  "item_completed",
  "turn_context",
  "compacted",
  "retained_context",
  "world_state",
  "thread_settings_applied",
  "additional_tools",
  "inter_agent_communication",
  "security_risk_score",
  "realtime_item",
  "user_message",
  "agent_message",
  "exec_command_begin",
  "exec_command_end",
  "mcp_tool_call_begin",
  "mcp_tool_call_end",
  "unknown_event",
];

function eventRecords() {
  const records = [
    null,
    true,
    42,
    [],
    {},
    { type: "unknown" },
    { type: "session_meta", payload: { id: "synthetic" } },
    { type: "session_meta_entry", payload: {} },
  ];
  for (const type of events) {
    records.push({
      type: "event_msg",
      payload: { type, message: "needle", item: {} },
    });
    records.push({
      type: "event_msg",
      payload: { [type]: { message: "needle", item: {} } },
    });
    records.push({ type, message: "needle", item: {} });
  }
  return records;
}

function responseRecords() {
  const records = [];
  for (const type of [
    "message",
    "function_call",
    "function_call_output",
    "custom_tool_call",
    "custom_tool_call_output",
    "reasoning",
    "other",
  ]) {
    for (const role of ["user", "assistant", "developer"])
      records.push({
        type: "response_item",
        payload: {
          type,
          role,
          content: [{ type: "input_text", text: "needle" }],
        },
      });
  }
  return records;
}

function boundaryRecords() {
  const records = [];
  records.push({
    type: "event_msg",
    payload: {
      turn_id: "first-metadata-key",
      user_message: { message: "needle" },
    },
  });
  records.push({
    type: "event_msg",
    payload: { type: "", user_message: { message: "needle" } },
  });
  records.push({
    type: "response_item",
    payload: { type: "function_call", name: {} },
  });
  records.push({
    type: "event_msg",
    payload: { type: "user_message", message: {} },
  });
  records.push({
    type: "event_msg",
    payload: { type: "user_message", message: '\\"\n'.repeat(10000) },
  });
  records.push(Array.from({ length: 4100 }, () => 0));
  for (const depth of [31, 32, 33, 150]) {
    let nested = "needle";
    for (let i = 0; i < depth; i++) nested = { nested };
    records.push(nested);
  }
  return records;
}

test("JSONL分类与Web投影在事件、response及有界解析边界保持一致", () => {
  const records = [
    ...eventRecords(),
    ...responseRecords(),
    ...boundaryRecords(),
  ];
  const rawValues = [
    ...records.map((record) => JSON.stringify(record)),
    "",
    "  ",
    "{broken",
    '"' + "x".repeat(65535) + '"',
    undefined,
  ];
  const context = {
    revision: "synthetic-revision",
    sessionId: "synthetic-session-reference",
  };
  for (let index = 0; index < rawValues.length; index++) {
    const raw = rawValues[index];
    const line = {
      lineNumber: index + 1,
      byteLength: raw === undefined ? 0 : Buffer.byteLength(raw),
      raw,
      oversized: false,
    };
    const projected = projectRolloutLines([line], context)[0];
    const expected = recordFilterType(
      projected.filterType ?? projected.kind,
      JSONL_RECORD_TYPES,
    );
    assert.equal(
      classifyJsonlLine(line, context),
      expected,
      `Web parity at line ${line.lineNumber}: ${raw?.slice(0, 100)}`,
    );
  }
});
