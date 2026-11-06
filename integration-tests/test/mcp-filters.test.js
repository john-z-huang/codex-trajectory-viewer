import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createAppServer } from "../../trajectory-server/server-dist/index.js";
import { classifyJsonlLine } from "../../trajectory-server/server-dist/analysis-classification.js";
import { projectRolloutLines } from "../../trajectory-web/src/lib/rollout.ts";
import {
  JSONL_RECORD_TYPES,
  recordFilterType,
} from "../../trajectory-web/src/lib/conversation-types.ts";
import { SQLITE_ITEM_TYPES } from "../../trajectory-web/src/lib/sqlite-history.ts";
import {
  jsonlFilterTypes,
  sqliteFilterTypes,
} from "../../trajectory-mcp/dist/type-filters.js";

const entry = fileURLToPath(
  new URL("../../trajectory-mcp/dist/index.js", import.meta.url),
);

function treeKeys(tree) {
  return tree.flatMap((option) => [
    option.value,
    ...treeKeys(option.children ?? []),
  ]);
}

test("MCP公开筛选枚举与Web树一致，JSONL分类含受限投影边界与Web完全一致", () => {
  assert.deepEqual(
    [...jsonlFilterTypes].sort(),
    treeKeys(JSONL_RECORD_TYPES).sort(),
  );
  assert.deepEqual(
    [...sqliteFilterTypes].sort(),
    treeKeys(SQLITE_ITEM_TYPES).sort(),
  );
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

test("真实stdio筛选跨稀疏扫描窗口，保留原行/记录位置并绑定SQLite续页筛选", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "ctv-mcp-filters-"));
  const home = path.join(temp, "codex"),
    sqliteHome = path.join(temp, "sqlite");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(sqliteHome);
  const records = [
    JSON.stringify({
      type: "session_meta",
      payload: { id: "filter-synthetic", cwd: "/synthetic/filters" },
    }),
  ];
  for (let i = 0; i < 300; i++)
    records.push(
      JSON.stringify({
        type: "event_msg",
        payload: { type: "token_count", message: "needle" },
      }),
    );
  const userLine = records.push(
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "needle user" }],
      },
    }),
  );
  const assistantLine = records.push(
    JSON.stringify({
      type: "event_msg",
      payload: { type: "agent_message", message: "needle assistant" },
    }),
  );
  const toolLine = records.push(
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "function_call",
        name: "synthetic",
        arguments: "needle",
      },
    }),
  );
  records.push(
    "{broken",
    "",
    JSON.stringify({ type: "unknown", payload: "needle" }),
  );
  await writeFile(
    path.join(home, "sessions/synthetic.jsonl"),
    records.join("\n"),
  );
  const history = new DatabaseSync(
    path.join(sqliteHome, "thread_history_1.sqlite"),
  );
  history.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE thread_items(thread_id TEXT, rollout_ordinal INTEGER, item_type TEXT, item_json TEXT, content TEXT)",
  );
  const insert = history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
  for (let i = 1; i <= 520; i++)
    insert.run(
      "filter-synthetic",
      i,
      "reasoning",
      '{"type":"reasoning"}',
      "needle reasoning",
    );
  const longContent = "needle 😀 message ".repeat(2000);
  insert.run(
    "filter-synthetic",
    521,
    "reasoning",
    '{"type":"userMessage"}',
    longContent,
  );
  insert.run(
    "filter-synthetic",
    522,
    "agentMessage",
    "{broken",
    "needle assistant",
  );
  insert.run(
    "filter-synthetic",
    523,
    "reasoning",
    '{"type":"reasoning","type":"mcpToolCall"}',
    "needle tool",
  );
  insert.run(
    "filter-synthetic",
    524,
    "userMessage",
    '{"type":"future-type"}',
    "needle unknown",
  );
  const state = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
  state.exec(
    "CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT); INSERT INTO threads VALUES('filter-synthetic','Filter synthetic','/synthetic/filters')",
  );
  state.close();
  const app = createAppServer({ home, sqliteHome });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: {
      ...process.env,
      CTV_MCP_SERVER_URL: `http://127.0.0.1:${app.address().port}`,
    },
    stderr: "pipe",
  });
  transport.stderr?.on("data", () => {});
  const client = new Client({ name: "synthetic-filters", version: "1.0.0" });
  t.after(async () => {
    await client.close();
    await new Promise((resolve) => app.close(resolve));
    history.close();
    await rm(temp, { recursive: true, force: true });
  });
  async function sourceHashes() {
    const hashes = {};
    for (const dir of [home, path.join(home, "sessions"), sqliteHome]) {
      hashes[dir] = (await readdir(dir)).sort();
      for (const entry of await readdir(dir, { withFileTypes: true }))
        if (entry.isFile())
          hashes[path.join(dir, entry.name)] = createHash("sha256")
            .update(await readFile(path.join(dir, entry.name)))
            .digest("hex");
    }
    return hashes;
  }
  const before = await sourceHashes();
  await client.connect(transport);
  async function call(name, args) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result));
    assert.ok(
      Buffer.byteLength(JSON.stringify(result)) <= (args.maxBytes ?? 16384),
    );
    return result.structuredContent;
  }
  const overview = await call("get_session", { sessionId: "filter-synthetic" });
  const sessionRef = overview.session.sessionRef,
    revision = overview.rollout.revision;
  const first = await call("read_rollout", {
    sessionRef,
    revision,
    includeTypes: ["user", "assistant"],
  });
  assert.equal(first.lines.length, 0);
  assert.equal(first.done, false);
  assert.equal(first.scan.scanLimited, true);
  assert.ok(first.nextLine > 1);
  const second = await call("read_rollout", {
    sessionRef,
    revision,
    includeTypes: ["user", "assistant"],
    line: first.nextLine,
  });
  assert.deepEqual(
    second.lines.map((line) => line.lineNumber),
    [userLine, assistantLine],
  );
  assert.deepEqual(
    second.lines.map((line) => line.filterType),
    ["user/message", "assistant/event"],
  );
  assert.equal(second.done, true);
  const excluded = await call("read_rollout", {
    sessionRef,
    revision,
    line: userLine,
    includeTypes: ["user", "assistant", "tool-call"],
    excludeTypes: ["assistant"],
  });
  assert.deepEqual(
    excluded.lines.map((line) => line.lineNumber),
    [userLine, toolLine],
  );
  const none = await call("read_rollout", {
    sessionRef,
    revision,
    includeTypes: [],
    line: userLine,
  });
  assert.equal(none.lines.length, 0);
  assert.equal(none.done, true);
  let found = await call("search_rollout", {
    sessionRef,
    revision,
    q: "needle",
    includeTypes: ["user"],
  });
  assert.equal(found.lineNumber, null);
  assert.equal(found.done, false);
  found = await call("search_rollout", {
    sessionRef,
    revision,
    q: "needle",
    includeTypes: ["user"],
    afterLine: found.nextAfterLine,
  });
  assert.equal(found.lineNumber, userLine);
  assert.equal(found.filterType, "user/message");
  const raw = await call("read_raw_line", { sessionRef, revision, line: 2 });
  assert.match(raw.raw, /token_count/);
  const tableRevision = overview.sqlite.find(
    (source) => source.table === "thread_items",
  ).revision;
  const sqlArgs = {
    sessionRef,
    revision: tableRevision,
    table: "thread_items",
    includeTypes: ["messages"],
    maxBytes: 4096,
  };
  let page = await call("read_sqlite", sqlArgs);
  assert.equal(page.rows.length, 0);
  assert.equal(page.scan.scanLimited, true);
  assert.ok(page.nextCursor);
  const mismatched = await client.callTool({
    name: "read_sqlite",
    arguments: { ...sqlArgs, cursor: page.nextCursor, includeTypes: ["tools"] },
  });
  assert.equal(mismatched.isError, true);
  assert.equal(
    JSON.parse(mismatched.content[0].text).error.code,
    "invalid_cursor",
  );
  const rows = [];
  for (let attempt = 0; page.nextCursor && attempt < 20; attempt++) {
    page = await call("read_sqlite", { ...sqlArgs, cursor: page.nextCursor });
    rows.push(...page.rows);
  }
  assert.equal(page.nextCursor, null);
  assert.deepEqual([...new Set(rows.map((row) => row.rowIndex))], [521, 522]);
  assert.ok(
    rows.every((row) =>
      ["userMessage", "agentMessage"].includes(row.filterType),
    ),
  );
  let match = await call("search_sqlite_history", {
    sessionRef,
    revision: tableRevision,
    q: "needle",
    includeTypes: ["messages"],
  });
  assert.equal(match.rowIndex, null);
  assert.equal(match.done, false);
  match = await call("search_sqlite_history", {
    sessionRef,
    revision: tableRevision,
    q: "needle",
    includeTypes: ["messages"],
    afterIndex: match.nextAfterIndex,
  });
  assert.equal(match.rowIndex, 521);
  assert.equal(match.filterType, "userMessage");
  assert.equal(typeof match.readCursor, "string");
  const directHit = await call("read_sqlite", {
    ...sqlArgs,
    cursor: match.readCursor,
    maxBytes: 8192,
    limit: 1,
  });
  assert.equal(directHit.rows[0].rowIndex, match.rowIndex);
  const terminalMatch = await call("search_sqlite_history", {
    sessionRef,
    revision: tableRevision,
    q: "needle unknown",
  });
  assert.equal(terminalMatch.rowIndex, 524);
  assert.equal(terminalMatch.done, true);
  const terminalHit = await call("read_sqlite", {
    sessionRef,
    revision: tableRevision,
    table: "thread_items",
    cursor: terminalMatch.readCursor,
    limit: 1,
  });
  assert.equal(terminalHit.rows[0].rowIndex, 524);
  const tools = await call("read_sqlite", {
    sessionRef,
    revision: tableRevision,
    table: "thread_items",
    includeTypes: ["calls"],
  });
  assert.equal(tools.rows.length, 0);
  const toolsNext = await call("read_sqlite", {
    sessionRef,
    revision: tableRevision,
    table: "thread_items",
    includeTypes: ["calls"],
    cursor: tools.nextCursor,
  });
  assert.deepEqual(
    toolsNext.rows.map((row) => row.rowIndex),
    [523],
  );
  assert.equal(toolsNext.rows[0].filterType, "mcpToolCall");
  const invalid = await client.callTool({
    name: "read_rollout",
    arguments: { sessionRef, revision, includeTypes: ["typo"] },
  });
  assert.equal(invalid.isError, true);
  const stateRevision = overview.sqlite.find(
    (source) => source.table === "threads",
  ).revision;
  const wrongTable = await client.callTool({
    name: "read_sqlite",
    arguments: {
      sessionRef,
      revision: stateRevision,
      table: "threads",
      excludeTypes: [],
    },
  });
  assert.equal(wrongTable.isError, true);
  assert.equal(
    JSON.parse(wrongTable.content[0].text).error.code,
    "invalid_input",
  );
  assert.deepEqual(await sourceHashes(), before);
});
