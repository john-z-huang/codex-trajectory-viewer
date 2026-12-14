import assert from "node:assert/strict";
import test from "node:test";
import { projectRolloutLines } from "../../src/lib/rollout.ts";
import { buildTreeEvidence } from "../../src/lib/session-tree/codex-adapter.ts";
import { buildTaskTree } from "../../src/lib/session-tree/model.ts";
import {
  conversationRows,
  formatDuration,
} from "../../src/lib/session-tree/conversation.ts";
import { replay } from "./codex-replay.js";

const event = (type, fields = {}) => ({
  type: "event_msg",
  payload: { type, ...fields },
});
const start = (turn_id, fields) =>
  event("task_started", { turn_id, ...fields });
const message = (id, phase) => ({
  type: "response_item",
  payload: {
    type: "message",
    id,
    role: "assistant",
    phase,
    content: [{ type: "output_text", text: "同一条答复" }],
  },
});
function project(records, links) {
  const entries = [];
  for (let i = 0; i < records.length; i += 32) {
    entries.push(
      ...projectRolloutLines(
        records.slice(i, i + 32).map((record, index) => ({
          lineNumber: i + index + 1,
          raw: JSON.stringify(record),
        })),
        { sessionId: "opaque", revision: "v1" },
      ),
    );
  }
  return buildTaskTree(
    buildTreeEvidence({
      entries,
      sessionId: "opaque",
      threadId: "thread",
      sources: [],
      rolloutComplete: true,
      historyComplete: true,
    }),
    links,
  );
}

test("按 T3 NDJSON 游标回放工具中断，只凭轮次终态推断，原生命令没有虚构的结束时间或退出码", () => {
  const transcript = `{"type":"transcript_start","protocol":"codex.app-server","provider":"codex","version":"1","scenario":"mid-command"}
{"type":"expect_outbound","frame":{"method":"turn/start","params":{"threadId":"thread"}}}
{"type":"emit_inbound","frame":{"method":"turn/started","params":{"threadId":"thread","turn":{"id":"one","status":"inProgress"}}}}
{"type":"emit_inbound","frame":{"method":"item/started","params":{"threadId":"thread","turnId":"one","item":{"type":"commandExecution","id":"shell","command":"echo test","status":"inProgress"}}}}
{"type":"expect_outbound","frame":{"method":"turn/interrupt","params":{"threadId":"thread","turnId":"one"}}}
{"type":"emit_inbound","frame":{"method":"turn/completed","params":{"threadId":"thread","turn":{"id":"one","status":"interrupted"}}}}
{"type":"runtime_exit","status":"success"}`;
  const outbound = [
    { params: { threadId: "thread" }, method: "turn/start" },
    { params: { turnId: "one", threadId: "thread" }, method: "turn/interrupt" },
  ];
  const run = () => project(replay(transcript, outbound)).turns[0].nodes[0];
  const command = run();
  assert.deepEqual(command, run());
  assert.throws(
    () => replay(transcript, outbound.toReversed()),
    /mid-command #0/,
  );
  assert.equal(command.nativeItemRefs[0].nativeId, "shell");
  assert.equal(command.nativeTurnRef.nativeId, "one");
  assert.equal(command.nativeThreadRef.nativeId, "thread");
  assert.equal(command.inference.basis[0].locator.position, 3);
  assert.match(command.activity.status, /已中断/);
  assert.equal(command.events[0].facts.status, "inProgress");
  assert.equal(command.activity.endedAt, null);
  assert.equal(command.activity.exitCode, null);
});

test("按明确任务和尝试 ID 分组，重复最终答复在轮内合并并保留原始 ID 与行号", () => {
  const tree = project([
    start("one", { run_id: "r", attempt_id: "a" }),
    event("task_complete", {
      turn_id: "one",
      status: "failed",
      prompt_dropped: true,
    }),
    start("two", { run_id: "r", attempt_id: "b" }),
    message("draft", "commentary"),
    message("plain"),
    message("first", "final_answer"),
    message("replayed", "final_answer"),
    start("three"),
    message("third", "final_answer"),
  ]);
  assert.deepEqual(
    tree.runs.map((r) => r.attempts.length),
    [2, 1],
  );
  assert.equal(tree.turns[0].promptDropped, true);
  assert.equal(tree.turns[1].promptDropped, false);
  const answers = tree.turns[1].nodes.filter((n) => n.kind === "answer");
  assert.equal(answers.length, 3);
  assert.deepEqual(
    answers[2].nativeItemRefs.map((r) => r.nativeId),
    ["first", "replayed"],
  );
  assert.deepEqual(
    answers[2].events.map((e) => e.locator.position),
    [6, 7],
  );
  assert.equal(tree.turns[2].nodes.length, 1);
});

test("已结束轮次接收迟到的后台输出和多条增量，不改变下一轮无标识消息的归属", () => {
  const tree = project([
    start("one"),
    event("exec_command_begin", { call_id: "c", command: "echo 1" }),
    event("turn_aborted", { turn_id: "one" }),
    start("two"),
    event("exec_command_output_delta", { call_id: "c", chunk: "a" }),
    event("exec_command_output_delta", { call_id: "c", chunk: "b" }),
    event("exec_command_end", {
      call_id: "c",
      exit_code: 0,
      aggregated_output: "最后一行",
    }),
    event("agent_message", { message: "新轮次" }),
  ]);
  const command = tree.turns[0].nodes[0];
  assert.deepEqual(
    command.events.map((e) => e.locator.position),
    [2, 5, 6, 7],
  );
  assert.equal(command.activity.exitCode, 0);
  assert.equal(command.inference, undefined);
  assert.match(command.preview, /后台命令已结束.*exit 0.*echo 1/s);
  assert.match(command.preview, /最后一行/);
  assert.equal(tree.turns[1].nodes[0].preview, "新轮次");
});

test("按同线程回退事件保留旧分支，忽略其他线程的回退，不截断超过 200 条的原始记录", () => {
  const tree = project([
    start("one"),
    ...Array.from({ length: 201 }, (_, i) =>
      event("agent_message", { message: String(i) }),
    ),
    start("two"),
    event("task_complete", { turn_id: "two" }),
    event("thread_rolled_back", { num_turns: 1 }),
    start("three"),
    event("thread_rolled_back", { thread_id: "foreign", num_turns: 1 }),
  ]);
  assert.deepEqual(
    tree.turns.map((t) => t.turnId),
    ["one", "three"],
  );
  assert.equal(tree.turns[0].nodes.length, 201);
  assert.deepEqual(
    tree.rolledBack.map((t) => t.turnId),
    ["two"],
  );
  assert.equal(tree.rolledBack[0].boundary.events[0].locator.position, 203);
});

test("用户输入跨中性元数据识别，指令与环境独立，Token 只计一次有身份的响应", () => {
  const user = (text) => ({
    type: "response_item",
    payload: {
      type: "message",
      role: "user",
      internal_chat_message_metadata_passthrough: { turn_id: "one" },
      content: [{ type: "input_text", text }],
    },
  });
  const usage = {
    type: "token_usage_record",
    payload: {
      thread_id: "thread",
      turn_id: "one",
      response_id: "resp",
      session_id: "thread",
      usage: {
        input_tokens: 10,
        cached_input_tokens: 3,
        output_tokens: 5,
        reasoning_output_tokens: 2,
        total_tokens: 15,
      },
    },
  };
  const tree = project([
    start("one"),
    user(
      "# AGENTS.md instructions for /synthetic\n<INSTRUCTIONS>约定</INSTRUCTIONS>",
    ),
    user("<environment_context>环境</environment_context>"),
    user("用户任务"),
    usage,
    event("user_message", { message: "用户任务" }),
    usage,
    {
      ...usage,
      payload: { ...usage.payload, thread_id: "foreign", turn_id: "other" },
    },
  ]);
  const turn = tree.turns[0];
  assert.deepEqual(
    turn.nodes.filter((n) => n.kind === "request").map((n) => n.events.length),
    [2],
  );
  assert.ok(turn.nodes.some((n) => n.title === "项目指令"));
  assert.ok(turn.nodes.some((n) => n.title === "环境信息"));
  assert.equal(turn.usage.total, 15);
  assert.equal(turn.usage.samples, 1);
  assert.equal(turn.usage.duplicates, 1);
});

test("先到的命令结果可等到明确的调用，冲突 ID 不借用当前轮次", () => {
  const tree = project([
    start("a"),
    event("exec_command_end", { call_id: "backwards", exit_code: 0 }),
    event("agent_message", { message: "仍属第一轮" }),
    start("b"),
    event("exec_command_begin", { call_id: "backwards" }),
    event("exec_command_begin", { call_id: "shared" }),
    start("c"),
    event("exec_command_begin", { call_id: "shared" }),
    event("exec_command_end", { call_id: "shared", exit_code: 1 }),
    event("task_complete", { turn_id: "c", status: "failed" }),
  ]);
  assert.equal(tree.turns[0].nodes[0].preview, "仍属第一轮");
  const tool = tree.turns[1].nodes.find((n) => n.callIds.includes("backwards"));
  assert.deepEqual(
    tool.events.map((e) => e.locator.position),
    [2, 5],
  );
  assert.equal(tool.activity.exitCode, 0);
  assert.equal(tree.context[0].events[0].locator.position, 9);
  assert.match(tree.turns[2].nodes[0].inference.status, /失败/);
  assert.equal(tree.turns[2].nodes[0].activity.exitCode, null);
});

test("子代理先报告完成再注册，按同一线程、父轮次和调用关联，重复候选不自动打开", () => {
  const records = [
    start("parent"),
    event("sub_agent_activity", {
      kind: "completed",
      agent_thread_id: "child",
      id: "subagent-completed-exact",
      call_id: "delegate",
    }),
    event("sub_agent_activity", {
      kind: "started",
      agent_thread_id: "child",
      id: "delegate",
    }),
  ];
  const link = {
    id: "child-id",
    available: true,
    threadId: "child",
    sessionId: "child",
    title: "子任务",
  };
  const tree = project(records, [link]);
  assert.equal(tree.children.length, 1);
  const child = tree.children[0];
  assert.equal(child.link.id, "child-id");
  assert.equal(child.scope.childTurnId, "exact");
  assert.deepEqual(
    child.events.map((e) => e.phase),
    ["begin", "end"],
  );
  assert.equal(tree.turns[0].nodes[0].children[0], child);
  assert.deepEqual(
    tree.turns[0].nodes[0].events.map((e) => e.locator.position),
    [2, 3],
  );
  const ambiguous = project(records, [link, { ...link, id: "other" }]);
  assert.equal(ambiguous.children[0].link.available, false);
  assert.match(ambiguous.children[0].link.reason, /多个候选/);
});

const call = (name, args) => ({
  type: "response_item",
  payload: {
    type: "function_call",
    name,
    call_id: name,
    arguments: JSON.stringify(args),
  },
});
const returned = (call_id, output = "ok") => ({
  type: "response_item",
  payload: { type: "function_call_output", call_id, output },
});

test("已完成轮次只折叠请求与答复间的工作，按逻辑调用汇总，展开顺序与原始证据可回查", () => {
  const [turn] = project([
    start("one"),
    event("user_message", { message: "检查目录" }),
    message("progress", "commentary"),
    call("read_file", { path: "/repo/src/a.ts" }),
    returned("read_file"),
    event("exec_command_begin", {
      call_id: "cmd",
      command: ["/bin/bash", "-lc", "echo sample"],
    }),
    event("exec_command_end", {
      call_id: "cmd",
      exit_code: 0,
      aggregated_output: "**plain**",
    }),
    call("grep", { pattern: "needle" }),
    returned("grep"),
    message("done", "final_answer"),
    event("task_complete", { turn_id: "one", duration_ms: 62500 }),
  ]).turns;
  const { rows } = conversationRows(turn, "/repo");
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["message", "group", "message"],
  );
  const group = rows[1];
  assert.equal(group.elapsed, "1 分 3 秒");
  assert.equal(group.summary, "读取文件 × 1 · 执行命令 × 1 · 另有 1 类操作");
  assert.deepEqual(
    group.entries.slice(1).map((e) => e.label),
    ["src/a.ts", "echo sample", "needle"],
  );
  const command = group.entries[2].node;
  assert.deepEqual(
    command.events.map((e) => e.locator.position),
    [6, 7],
  );
  assert.equal(command.activity.output[0].kind, "plain");
  assert.deepEqual(
    [rows[0].node, ...group.entries.map((e) => e.node), rows[2].node],
    turn.nodes,
  );
  assert.equal(formatDuration(59500), "1 分");
  assert.equal(formatDuration(null), undefined);
});

test("轮内追加请求前的答复、失败和中断均保留在对话中，未结束的命令不虚构结果", () => {
  const [first, second] = project([
    start("one"),
    event("user_message", { message: "先运行" }),
    message("prior"),
    event("user_message", { message: "再检查", turn_id: "one" }),
    event("exec_command_begin", { call_id: "error", command: "false" }),
    event("exec_command_end", { call_id: "error", exit_code: 1 }),
    message("done", "final_answer"),
    event("task_complete", { turn_id: "one" }),
    start("two"),
    message("progress", "commentary"),
    event("exec_command_begin", { call_id: "pending", command: "sleep 5" }),
    event("turn_aborted", { turn_id: "two" }),
  ]).turns;
  const { rows } = conversationRows(first);
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["message", "message", "message", "entry", "message"],
  );
  assert.equal(rows[3].entry.node.activity.exitCode, 1);
  const unfinished = conversationRows(second).rows;
  assert.deepEqual(
    unfinished.map((r) => r.kind),
    ["message", "entry"],
  );
  assert.match(unfinished[1].entry.node.inference.status, /已中断/);
  assert.equal(unfinished[1].entry.node.activity.exitCode, null);
});

test("系统与开发者消息只归入轮次详情，搜索、MCP 和计划使用原生字段", () => {
  const [turn] = project([
    start("one"),
    ...["system", "developer"].map((role) => ({
      type: "response_item",
      payload: {
        type: "message",
        role,
        content: [{ type: "input_text", text: "**配置**" }],
      },
    })),
    {
      type: "response_item",
      payload: {
        type: "web_search_call",
        action: { type: "search", query: "local" },
      },
    },
    event("mcp_tool_call_begin", {
      call_id: "mcp",
      invocation: { server: "test", tool: "list_items", arguments: {} },
    }),
    event("mcp_tool_call_end", { call_id: "mcp", result: { content: [] } }),
    call("update_plan", {
      plan: [
        { step: "检查来源", status: "completed" },
        { step: "核对结果", status: "in_progress" },
      ],
    }),
    returned("update_plan"),
    message("done", "final_answer"),
    event("task_complete", { turn_id: "one" }),
  ]).turns;
  const { rows, context } = conversationRows(turn);
  assert.deepEqual(
    context.map((n) => n.title),
    ["系统指令", "开发者指令"],
  );
  assert.ok(context.every((n) => !n.activity.display.markdown));
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["group", "entry", "message"],
  );
  assert.deepEqual(
    rows[0].entries.map((e) => e.label),
    ["local", "list_items"],
  );
  assert.equal(rows[1].entry.action, "plan");
  assert.deepEqual(
    rows[1].entry.plan.map((step) => step.status),
    ["已完成", "进行中"],
  );
});

test("简短收尾前的完整答复和异步通知保持可见，过程说明仍可折叠", () => {
  const answer = message("full");
  answer.payload.content[0].text =
    "## 验收结果\n\n" + "这是合成的完整说明。".repeat(20);
  const notification = message("notice", "commentary");
  notification.payload.delivery = "async";
  const [turn] = project([
    start("one"),
    message("progress", "commentary"),
    answer,
    notification,
    message("done", "final_answer"),
    event("task_complete", { turn_id: "one" }),
  ]).turns;
  const { rows } = conversationRows(turn);
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["group", "message", "message", "message"],
  );
  assert.deepEqual(
    rows.slice(1).map((r) => r.node.nativeItemRefs[0].nativeId),
    ["full", "notice", "done"],
  );
});

test("文件更新汇总去重且只缩短当前 cwd 下的路径，命令数组去除外层 shell", () => {
  const [turn] = project([
    start("edit"),
    call("apply_patch", {
      patch:
        "*** Begin Patch\n*** Update File: /repo/doc.md\n*** Add File: /repo-other/test.ts\n*** Update File: doc.md\n*** End Patch",
    }),
    returned("apply_patch"),
    call("shell", { command: ["/bin/zsh", "-lc", "echo ok"] }),
    returned("shell"),
    message("done", "final_answer"),
    event("task_complete", { turn_id: "edit" }),
  ]).turns;
  const [group] = conversationRows(turn, "/repo").rows;
  assert.equal(group.summary, "修改文件 × 1 · 执行命令 × 1");
  assert.deepEqual(group.entries[0].files, ["doc.md", "/repo-other/test.ts"]);
  assert.equal(group.entries[1].label, "echo ok");
});
