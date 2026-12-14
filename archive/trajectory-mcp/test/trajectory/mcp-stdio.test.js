import assert from "node:assert/strict";
import test from "node:test";
import { createMcpFixture, toolError } from "./fixtures/mcp-client.js";
import {
  sessionRef,
  rolloutRevision,
  sqliteRevision,
  summary,
} from "./fixtures/mcp-records.js";

test("SDK 初始化提供有界操作说明，且不读取 HTTP 数据", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const instructions = client.getInstructions();
  assert.equal(typeof instructions, "string");
  assert.ok(instructions.length > 0);
  assert.ok(Buffer.byteLength(instructions) <= 4096);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  assert.equal(fixture.requests.length, 0);
});
test("筛选工具拒绝服务端静默忽略筛选条件的响应", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  for (const [name, args] of [
    ["read_rollout", { revision: rolloutRevision, includeTypes: ["user"] }],
    [
      "search_rollout",
      { revision: rolloutRevision, q: "needle", excludeTypes: ["event"] },
    ],
    [
      "read_sqlite",
      { revision: sqliteRevision, table: "thread_items", includeTypes: [] },
    ],
    [
      "search_sqlite_history",
      { revision: sqliteRevision, q: "needle", excludeTypes: [] },
    ],
  ]) {
    const result = await client.callTool({
      name,
      arguments: { sessionRef, ...args },
    });
    assert.equal(result.isError, true);
    assert.equal(toolError(result).code, "invalid_server_response");
  }
});
test("非法 rollout 筛选条件在发送 HTTP 请求前被拒绝", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const requestsBefore = fixture.requests.length;
  for (const includeTypes of [
    ["unknown-type"],
    ["userMessage"],
    Array(65).fill("user"),
    "user",
    null,
  ]) {
    const result = await client.callTool({
      name: "read_rollout",
      arguments: { sessionRef, revision: rolloutRevision, includeTypes },
    });
    assert.equal(result.isError, true);
  }
  assert.equal(fixture.requests.length, requestsBefore);
});
test("SDK 列出八个工具，且均提供只读注解和输出 schema", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    "get_session",
    "list_sessions",
    "read_raw_line",
    "read_rollout",
    "read_sqlite",
    "read_sqlite_value",
    "search_rollout",
    "search_sqlite_history",
  ]);
  for (const tool of tools.tools) {
    assert.equal(tool.annotations?.readOnlyHint, true);
    assert.ok(tool.outputSchema, `${tool.name} declares an output schema`);
  }
});
test("SDK 搜索 schema 限制字面查询长度", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const tools = await client.listTools();
  const toolByName = new Map(tools.tools.map((tool) => [tool.name, tool]));
  assert.equal(
    toolByName.get("search_rollout").inputSchema.properties.q.maxLength,
    256,
  );
  assert.equal(
    toolByName.get("search_sqlite_history").inputSchema.properties.q.maxLength,
    256,
  );
  assert.equal(
    toolByName.get("list_sessions").inputSchema.properties.q.maxLength,
    256,
  );
});
test("SDK 输入 schema 限制来源字符串长度，并仅允许列出的 SQLite 表", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const tools = await client.listTools();
  const toolByName = new Map(tools.tools.map((tool) => [tool.name, tool]));
  assert.equal(
    toolByName.get("list_sessions").inputSchema.properties.cwd.maxLength,
    65536,
  );
  assert.equal(
    toolByName.get("read_sqlite_value").inputSchema.properties.column.maxLength,
    65536,
  );
  assert.equal(
    toolByName.get("read_sqlite_value").inputSchema.properties.revision
      .maxLength,
    16384,
  );
  assert.deepEqual(
    toolByName.get("read_sqlite").inputSchema.properties.table.enum,
    ["threads", "thread_turns", "thread_items", "thread_goals"],
  );
  assert.deepEqual(
    toolByName.get("read_sqlite_value").inputSchema.properties.table.enum,
    ["threads", "thread_turns", "thread_items", "thread_goals"],
  );
});
test("list_sessions 的短查询使用 GET", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const listedRequestIndex = fixture.requests.length;
  const listed = await client.callTool({
    name: "list_sessions",
    arguments: { limit: 20 },
  });
  assert.equal(listed.isError, undefined);
  assert.equal(listed.structuredContent.sessions[0].sessionRef, sessionRef);
  assert.equal(fixture.requests[listedRequestIndex].method, "GET");
  assert.equal(
    fixture.requests[listedRequestIndex].pathname,
    "/api/mcp/sessions",
  );
});
test("list_sessions 的较长 cwd 通过 JSON POST 封装传递", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const longCwd = "中".repeat(1500);
  const longCwdRequestIndex = fixture.requests.length;
  const longCwdList = await client.callTool({
    name: "list_sessions",
    arguments: { cwd: longCwd },
  });
  assert.equal(longCwdList.isError, undefined);
  const longCwdRequest = fixture.requests[longCwdRequestIndex];
  assert.equal(longCwdRequest.method, "POST");
  assert.equal(longCwdRequest.pathname, "/api/mcp/query");
  assert.equal(longCwdRequest.contentType, "application/json");
  assert.deepEqual(Object.keys(longCwdRequest.body).sort(), ["params"]);
  assert.equal(longCwdRequest.body.params.cwd, longCwd);
});
test("get_session 解析自然 ID 与不透明引用，并返回两个来源的版本", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const overview = await client.callTool({
    name: "get_session",
    arguments: { sessionId: summary.sessionId },
  });
  assert.equal(overview.structuredContent.rollout.revision, rolloutRevision);
  assert.equal(
    overview.structuredContent.sqlite.find(
      (entry) => entry.table === "thread_items",
    ).revision,
    sqliteRevision,
  );
  const overviewByRef = await client.callTool({
    name: "get_session",
    arguments: { sessionRef },
  });
  assert.equal(overviewByRef.structuredContent.session.sessionRef, sessionRef);
});
test("过期 rollout 错误提供重新调用 get_session 的恢复指引", async (t) => {
  const fixture = await createMcpFixture(t, "stale");
  const { client } = fixture;
  const stale = await client.callTool({
    name: "read_rollout",
    arguments: { sessionRef, revision: rolloutRevision, line: 1 },
  });
  assert.equal(stale.isError, true);
  assert.equal(toolError(stale).code, "stale_revision");
  assert.match(toolError(stale).recovery, /get_session/);
});
test("自然 ID 不存在时返回 not_found", async (t) => {
  const fixture = await createMcpFixture(t, "stale");
  const { client } = fixture;
  const missing = await client.callTool({
    name: "get_session",
    arguments: { sessionId: "missing" },
  });
  assert.equal(missing.isError, true);
  assert.equal(toolError(missing).code, "not_found");
});
test("自然 ID 有歧义时返回两个候选会话", async (t) => {
  const fixture = await createMcpFixture(t, "ambiguous");
  const { client } = fixture;
  const ambiguous = await client.callTool({
    name: "get_session",
    arguments: { sessionId: summary.sessionId },
  });
  assert.equal(ambiguous.isError, true);
  assert.equal(toolError(ambiguous).code, "ambiguous_session");
  assert.equal(toolError(ambiguous).details.candidates.length, 2);
});
