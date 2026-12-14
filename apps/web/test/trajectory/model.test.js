import assert from "node:assert/strict";
import test from "node:test";
import { buildTrajectory } from "../../src/lib/trajectory/index.ts";
import { projectRolloutLines } from "../../src/lib/rollout.ts";

const event = (type, fields = {}) => ({
  type: "event_msg",
  payload: { type, ...fields },
});
const item = (type, fields) => ({
  type: "response_item",
  payload: { type, ...fields },
});
const begin = event("task_started", {
  turn_id: "turn",
  started_at: 1800000000,
  turn_attribution: { parent_turn_id: "p", root_turn_id: "r" },
});
const command = item("function_call", {
  call_id: "call",
  name: "exec_command",
  arguments: '{"cmd":"pwd"}',
});
const result = item("function_call_output", {
  call_id: "call",
  output: "test output",
});

const userProjection = (text, turn_id = "turn") =>
  item("message", {
    role: "user",
    internal_chat_message_metadata_passthrough: { turn_id },
    content: [{ type: "input_text", text }],
  });

test("同轮生成上下文和双写请求共用一轮，逻辑活动保留原始证据", () => {
  const request = {
    type: "event_msg",
    payload: { user_message: { message: "检查代码" } },
  };
  const copy = userProjection("检查代码");
  for (const pair of [
    [request, copy],
    [copy, request],
  ]) {
    const result = model([
      begin,
      userProjection("<environment_context>env</environment_context>"),
      userProjection(
        "# AGENTS.md instructions for /demo\n<INSTRUCTIONS>rules</INSTRUCTIONS>",
      ),
      ...pair,
      command,
    ]);
    assert.equal(result.turns.length, 1);
    const [turn] = result.turns;
    assert.deepEqual(
      turn.activities.map((a) => a.kind),
      ["context", "context", "user", "tool"],
    );
    const prompt = turn.activities[2];
    assert.deepEqual(
      prompt.events.map((e) => e.locator.position),
      [4, 5],
    );
    assert.equal(prompt.relations[0].kind, "representation");
    assert.equal(prompt.display.text, "检查代码");
    assert.equal(turn.events[1].entry.kind, "user");
    assert.equal(turn.events[1].entry.originalLocator.lineNumber, 2);
  }
});

test("用户投影不跨轮次或记录缺口合并，矛盾的显式轮次保留为未关联", () => {
  const request = event("user_message", {
    message: "再试一次",
    turn_id: "turn",
  });
  const conflict = userProjection("冲突", "other");
  conflict.payload.turn_id = "turn";
  const result = model([
    begin,
    request,
    userProjection("再试一次", "next"),
    conflict,
  ]);
  assert.deepEqual(
    result.turns.map((turn) => turn.turnId),
    ["turn", "next"],
  );
  assert.equal(result.unassigned[0].events[0].locator.position, 4);
  assert.match(result.warnings.join(), /冲突/);
  const anchored = model([
    begin,
    event("user_message", { message: "再试一次" }),
    userProjection("再试一次", "next"),
  ]);
  assert.deepEqual(
    anchored.turns.map((turn) => turn.activities.map((a) => a.events.length)),
    [[1], [1]],
  );
  const gap = projectRolloutLines(
    [request, userProjection("再试一次")].map((record, i) => ({
      lineNumber: 1 + i * 32,
      raw: JSON.stringify(record),
    })),
  );
  assert.equal(
    model([], [], [], { entries: gap }).turns[0].activities.length,
    2,
  );
});

test("同轮重复提问或 ID 冲突时，不按相同正文猜测配对", () => {
  const request = event("user_message", { turn_id: "turn", message: "继续" });
  const copy = userProjection("继续");
  const repeated = model([begin, request, request, copy]);
  assert.equal(repeated.turns[0].activities.length, 3);
  request.payload.item_id = "one";
  copy.payload.id = "two";
  assert.equal(model([begin, request, copy]).turns[0].activities.length, 2);
});

test("轮次中断时提示未结束的命令，补到迟到的执行结果后以实际退出码为准", () => {
  const records = [
    begin,
    command,
    event("exec_command_begin", { call_id: "call", status: "in_progress" }),
    event("turn_aborted", { turn_id: "turn" }),
  ];
  const pending = model(records).turns[0].activities[0];
  assert.equal(pending.executionEnded, false);
  assert.equal(pending.endedAt, null);
  assert.match(pending.status, /轮次已中断/);
  const finished = model([
    ...records,
    event("exec_command_end", {
      turn_id: "turn",
      call_id: "call",
      exit_code: 0,
    }),
  ]).turns[0].activities[0];
  assert.equal(finished.status, "成功");
  assert.equal(finished.executionEnded, true);
});
const sql = (type, fields = {}, id = "call") => ({
  thread_id: "thread",
  turn_id: "turn",
  item_id: id,
  item_json: JSON.stringify({ type, ...fields }),
});
function model(records, rows = [], turns = [], overrides = {}) {
  return buildTrajectory({
    entries: projectRolloutLines(
      records.map((record, index) => ({
        lineNumber: index + 1,
        raw: typeof record === "string" ? record : JSON.stringify(record),
      })),
      { sessionId: "opaque", revision: "json-1" },
    ),
    sources: [
      {
        database: "thread_history_1.sqlite",
        available: true,
        tables: [
          { table: "thread_turns", available: true, rows: turns },
          { table: "thread_items", available: true, rows },
        ],
      },
    ],
    sessionId: "opaque",
    threadId: "thread",
    supplementRevision: "sql-1",
    rolloutComplete: true,
    historyComplete: true,
    ...overrides,
  });
}
test("以实际协议中的命令数组、执行条目和快照补齐同一活动，保留阶段和定位", () => {
  const records = [
    begin,
    command,
    event("exec_command_begin", {
      command: ["pwd"],
      call_id: "call",
      started_at_ms: 1800000000100,
    }),
    event("exec_command_end", {
      command: ["pwd"],
      call_id: "call",
      completed_at_ms: 1800000000600,
      exit_code: 0,
      aggregated_output: "test output",
    }),
    result,
    event("item_completed", {
      item: {
        type: "CommandExecution",
        id: "call",
        status: "completed",
        aggregated_output: "test output",
      },
    }),
    event("task_complete", { turn_id: "turn", completed_at: 1800000001 }),
  ];
  const page1 = model(records.slice(0, 2), [], [], { rolloutComplete: false });
  const rows = [
    sql("commandExecution", {
      exitCode: 0,
      durationMs: 500,
      status: "completed",
      aggregatedOutput: "test output",
    }),
  ];
  const {
    turns: [turn],
  } = model(records, rows, [{ turn_id: "turn", status: "completed" }]);
  assert.equal(turn.activities.length, 1);
  assert.equal(turn.durationMs, 1000);
  assert.equal(turn.parentTurnId, "p");
  assert.equal(turn.rootTurnId, "r");
  assert.equal(turn.boundaries.length, 3);
  const [activity] = turn.activities;
  assert.equal(activity.id, page1.turns[0].activities[0].id);
  assert.equal(activity.id, model([], rows).turns[0].activities[0].id);
  assert.notEqual(
    activity.id,
    model(records, rows, [], { sessionId: "different" }).turns[0].activities[0]
      .id,
  );
  assert.deepEqual(
    activity.events.map((event) => event.phase),
    ["request", "begin", "end", "return", "complete", "snapshot"],
  );
  assert.deepEqual(
    activity.events.map((event) => event.locator.position),
    [2, 3, 4, 5, 6, 1],
  );
  assert.equal(activity.threadId, "thread");
  assert.equal(activity.events[0].sessionId, "opaque");
  assert.equal(activity.events[0].locator.revision, "json-1");
  assert.equal(activity.events.at(-1).locator.revision, "sql-1");
  assert.equal(activity.durationMs, 500);
  assert.equal(activity.returned, true);
  assert.equal(activity.executionEnded, true);
  assert.equal(activity.status, "成功");
  assert.equal(activity.output.length, 1);
  assert.equal(activity.output[0].text, "test output");
  assert.deepEqual(activity.warnings, []);
});
test("返回不表示执行结束，超长、损坏、上下文与线程冲突均有独立证据", () => {
  const source = model(
    [
      { type: "turn_context", payload: {} },
      begin,
      command,
      result,
      "{broken",
      "x".repeat(70000),
    ],
    [
      {
        ...sql("commandExecution", { status: "completed" }),
        thread_id: "other",
      },
    ],
  );
  const [turn] = source.turns;
  const [tool] = turn.activities;
  assert.equal(turn.status, "状态未记录");
  assert.equal(turn.durationMs, null);
  assert.ok(tool.returned && !tool.executionEnded);
  assert.equal(tool.status, "状态未记录");
  assert.equal(tool.endedAt, null);
  assert.deepEqual(
    turn.activities.slice(1).map((a) => a.display.kind),
    ["invalid", "oversized"],
  );
  assert.deepEqual(
    source.unassigned.flatMap((g) => g.events.map((e) => e.source)),
    ["jsonl", "sqlite"],
  );
  assert.equal(turn.events.at(-1).locator.position, 6);
  assert.match(source.warnings.join(" "), /标识冲突/);
});
test("SQLite 行与正文的条目标识冲突时，不能把另一调用的成功结果归给本次请求", () => {
  const row = sql("commandExecution", {
    id: "other",
    status: "completed",
    exitCode: 0,
    aggregatedOutput: "other result",
  });
  const source = model([begin, command], [row]);
  const [tool] = source.turns[0].activities;
  assert.equal(tool.status, "状态未记录");
  assert.equal(tool.executionEnded, false);
  assert.deepEqual(tool.output, []);
  assert.equal(tool.events.length, 1);
  assert.match(source.warnings.join(" "), /标识冲突/);
  const [evidence] = source.unassigned[0].events;
  assert.equal(evidence.entry.rawValue.item_json, row.item_json);
  assert.equal(evidence.locator.position, 1);
});
test("长命令结果在轻量页保留正文和结束状态，不重复占用预览预算", () => {
  const output = "中文\n".repeat(5000);
  const end = event("exec_command_end", {
    command: ["pwd"],
    call_id: "call",
    exit_code: 0,
    aggregated_output: output,
  });
  const [turn] = model([begin, command, end]).turns;
  assert.equal(turn.activities.length, 1);
  const [tool] = turn.activities;
  assert.equal(tool.status, "成功");
  assert.equal(tool.output[0].text, output);
  const { entry, locator } = tool.events[1];
  assert.equal(entry.kind, "tool-result");
  assert.ok(entry.text.includes(output));
  assert.ok(Buffer.byteLength(JSON.stringify(entry)) <= 64 * 1024);
  assert.equal(locator.position, 3);
});
test("冲突值不静默覆盖，重复调用、异类 ID 与显式因果关系不会串联", () => {
  const source = model(
    [
      begin,
      command,
      event("exec_command_end", {
        call_id: "call",
        exit_code: 1,
        status: "failed",
        completed_at_ms: 1800000000700,
        aggregated_output: "bad",
        error: "failed",
      }),
      event("agent_message", { item_id: "call", message: "same" }),
      event("agent_message", { item_id: "other", message: "same" }),
      event("sub_agent_activity", {
        event_id: "call",
        kind: "started",
        agent_thread_id: "child",
      }),
      event("task_interrupted", { turn_id: "turn" }),
    ],
    [
      {
        ...sql("commandExecution", {
          arguments: "different",
          exitCode: 0,
          status: "completed",
          aggregatedOutput: "ok",
        }),
        completed_at_ms: 1800000000800,
      },
    ],
  );
  const [turn] = source.turns;
  assert.equal(turn.status, "已中断");
  assert.deepEqual(
    turn.activities.map((a) => a.kind),
    ["tool", "assistant", "assistant", "delegation"],
  );
  const [tool] = turn.activities;
  for (const conflict of ["状态", "退出码", "结束时间", "参数", "结果"])
    assert.ok(tool.warnings.some((w) => w.includes(conflict)));
  assert.equal(tool.status, "状态冲突");
  assert.equal(tool.error, "failed");
  assert.equal(tool.events.length, 3);
  assert.equal(turn.activities.at(-1).relations[0].kind, "cause");
  const retries = model([begin, command, command, result]);
  assert.equal(retries.turns[0].activities.length, 3);
  assert.equal(new Set(retries.turns[0].activities.map((a) => a.id)).size, 3);
});
test("并发调用按请求顺序保留，推理、Hook 和文件变更使用各自身份", () => {
  const records = [
    begin,
    command,
    item("function_call", { call_id: "parallel", name: "exec_command" }),
    item("function_call_output", {
      call_id: "parallel",
      output: "test output",
    }),
    result,
    event("hook_started", {
      run: { id: "call", status: "running", entries: [] },
    }),
    {
      type: "event_msg",
      payload: {
        hook_completed: {
          run: {
            id: "call",
            status: "completed",
            entries: [{ kind: "warning", text: "hook-final" }],
          },
        },
      },
    },
    event("patch_apply_begin", { call_id: "patch", changes: { file: "diff" } }),
    event("patch_apply_end", {
      call_id: "patch",
      success: false,
      stderr: "error",
    }),
    item("reasoning", { id: "thought", summary: ["check"] }),
    event("item_completed", {
      item: { type: "Reasoning", id: "thought", summary_text: ["check"] },
    }),
  ];
  const [turn] = model(records, [
    sql("reasoning", { summary: ["check"] }, "thought"),
    sql("fileChange", { status: "failed" }, "patch"),
  ]).turns;
  assert.deepEqual(
    turn.activities.map((a) => [a.kind, a.events.length]),
    [
      ["tool", 2],
      ["tool", 2],
      ["hook", 2],
      ["file", 3],
      ["reasoning", 3],
    ],
  );
  assert.equal(turn.activities[2].status, "已完成");
  const hook = turn.activities[2];
  assert.match(hook.output[0].text, /hook-final/);
  assert.deepEqual(hook.display.contentParts, hook.output);
  assert.doesNotMatch(hook.warnings.join(" "), /结果冲突/);
  assert.equal(turn.activities[3].status, "失败");
  assert.equal(turn.activities[0].events.at(-1).locator.position, 5);
});
test("单来源隔离，双来源按调用定位 SQLite 委派，长参数仍可关联", () => {
  const args = "x".repeat(40000);
  const records = [
    begin,
    item("function_call", {
      call_id: "spawn",
      name: "spawn_agent",
      arguments: args,
    }),
    event("agent_message", { message: "after" }),
  ];
  const rows = [
    sql(
      "subAgentActivity",
      { id: "spawn", kind: "started", agentThreadId: "child" },
      "start",
    ),
    sql(
      "subAgentActivity",
      {
        id: "subagent-completed-child-turn",
        kind: "completed",
        agentThreadId: "child",
      },
      "end",
    ),
  ];
  const json = model(records, rows, [], { mode: "jsonl" });
  const sqlite = model(records, rows, [], { mode: "sqlite" });
  assert.equal(json.turns[0].activities.length, 2);
  assert.equal(sqlite.turns[0].activities.length, 1);
  const [tool, delegation, answer] = model(records, rows).turns[0].activities;
  assert.equal(tool.input[0].text, args);
  assert.equal(delegation.id, sqlite.turns[0].activities[0].id);
  assert.deepEqual(
    delegation.relations.map((relation) => relation.kind),
    ["cause", "phase"],
  );
  assert.equal(answer.kind, "assistant");
});
