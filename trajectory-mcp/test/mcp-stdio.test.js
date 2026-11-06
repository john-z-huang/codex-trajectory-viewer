import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { after, before, test } from "node:test";
import { TrajectoryApiClient } from "../dist/api-client.js";

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const sessionRef = "opaque_ref_1";
const rolloutRevision = "rollout-rev-1";
const sqliteRevision = "items-rev-1";
const longRolloutRevision = "r".repeat(562);
const summary = {
  sessionRef,
  sessionId: "session-natural-1",
  title: "Synthetic session",
  preview: "Synthetic preview",
  cwd: "/fixtures/example-project",
  archived: false,
  timestamp: "2026-11-06T00:00:00.000Z",
  agent: null,
};
const keyed = JSON.stringify({
  type: "event_msg",
  payload: {
    user_message: {
      message: "hello",
      turn_id: "turn-keyed",
      call_id: "call-keyed",
    },
  },
});
const discriminated = JSON.stringify({
  type: "event_msg",
  payload: {
    type: "agent_message",
    turn_id: "turn-discriminator",
    call_id: "call-discriminator",
  },
});
const longSource = "🙂漢字".repeat(500);
const blobSource = Buffer.from(
  Array.from({ length: 6200 }, (_, index) => index % 256),
);
const shortBlobSource = Buffer.from(
  Array.from({ length: 90 }, (_, index) => index),
);

let httpServer;
let baseUrl;
let serverMode = "normal";
const httpRequests = [];

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

function toolError(result) {
  return JSON.parse(result.content[0].text).error;
}

function tableStatus(table) {
  return {
    database:
      table === "threads"
        ? "state_5.sqlite"
        : table === "thread_goals"
          ? "goals_1.sqlite"
          : "thread_history_1.sqlite",
    table,
    available: true,
    revision: table === "thread_items" ? sqliteRevision : `${table}-rev-1`,
    totalRows: 1,
  };
}

function utf8Chunk(source, offset, maxBytes) {
  const chars = [...source];
  let bytePosition = 0;
  let selected = "";
  for (const char of chars) {
    const charBytes = Buffer.byteLength(char, "utf8");
    if (bytePosition < offset) {
      bytePosition += charBytes;
      continue;
    }
    if (Buffer.byteLength(selected, "utf8") + charBytes > maxBytes) break;
    selected += char;
    bytePosition += charBytes;
  }
  const nextOffset = offset + Buffer.byteLength(selected, "utf8");
  return {
    selected,
    nextOffset,
    done: nextOffset >= Buffer.byteLength(source, "utf8"),
  };
}

async function handleRequest(request, response) {
  const actualUrl = new URL(request.url ?? "/", baseUrl);
  let url = actualUrl;
  let postBody;
  if (request.method === "POST") {
    if (actualUrl.pathname !== "/api/mcp/query") {
      sendJson(response, 404, { error: "missing", code: "not_found" });
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    try {
      postBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      sendJson(response, 400, {
        error: "invalid JSON body",
        code: "invalid_input",
      });
      return;
    }
    if (
      !postBody ||
      typeof postBody.params !== "object" ||
      Array.isArray(postBody.params)
    ) {
      sendJson(response, 400, {
        error: "invalid query envelope",
        code: "invalid_input",
      });
      return;
    }
    const logicalPath =
      postBody.sessionRef === undefined
        ? "/api/mcp/sessions"
        : `/api/mcp/sessions/${encodeURIComponent(postBody.sessionRef)}`;
    url = new URL(logicalPath, baseUrl);
    for (const [key, value] of Object.entries(postBody.params)) {
      if (typeof value === "string") url.searchParams.set(key, value);
    }
  }
  httpRequests.push({
    method: request.method,
    pathname: actualUrl.pathname,
    contentType: request.headers["content-type"],
    body: postBody,
  });
  if (url.pathname === "/api/mcp/sessions") {
    if (serverMode === "redirect") {
      response.writeHead(302, {
        location: "http://example.com/api/mcp/sessions",
      });
      response.end();
      return;
    }
    if (serverMode === "delayed") {
      setTimeout(
        () =>
          sendJson(response, 200, {
            sessions: [summary],
            total: 1,
            nextCursor: null,
          }),
        1400,
      );
      return;
    }
    if (serverMode === "partial") {
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
      });
      response.write("{");
      setTimeout(() => {
        if (!response.destroyed)
          response.end('"sessions":[],"total":0,"nextCursor":null}');
      }, 1400);
      return;
    }
    if (serverMode === "budget") {
      sendJson(response, 413, {
        error: "Response metadata is too large.",
        code: "budget_too_small",
      });
      return;
    }
    const matches =
      url.searchParams.get("sessionId") === "missing"
        ? []
        : serverMode === "ambiguous"
          ? [
              summary,
              {
                ...summary,
                sessionRef: "opaque_ref_2",
                cwd: "/fixtures/other-project",
              },
            ]
          : [summary];
    sendJson(response, 200, {
      sessions: matches,
      total: matches.length,
      nextCursor: null,
    });
    return;
  }
  const specialRef =
    serverMode === "zeroRaw"
      ? "s".repeat(721)
      : serverMode === "zeroSqlite"
        ? "s".repeat(601)
        : serverMode === "blobPreviewBudget"
          ? "s".repeat(469)
          : sessionRef;
  if (url.pathname !== `/api/mcp/sessions/${specialRef}`) {
    sendJson(response, 404, { error: "missing", code: "not_found" });
    return;
  }
  const view = url.searchParams.get("view");
  if (view === "overview") {
    sendJson(response, 200, {
      session: summary,
      rollout: {
        revision: rolloutRevision,
        totalLines: 4,
        totalBytes: 256,
        summaryComplete: true,
        warnings: [],
      },
      sqlite: ["threads", "thread_turns", "thread_items", "thread_goals"].map(
        tableStatus,
      ),
      subagents: [],
      subagentsTotal: 0,
      subagentsComplete: true,
    });
    return;
  }
  if (view === "page") {
    if (serverMode === "stale") {
      sendJson(response, 409, {
        error: "The rollout changed.",
        code: "stale_revision",
      });
      return;
    }
    const startLine = Number(url.searchParams.get("line") ?? "1");
    if (serverMode === "largePage") {
      const requestedLimit = Number(url.searchParams.get("limit") ?? "32");
      const lines = Array.from(
        { length: Math.min(requestedLimit, 65 - startLine + 1) },
        (_, index) => {
          const lineNumber = startLine + index;
          const raw = JSON.stringify({
            type: "event_msg",
            payload: {
              type: "assistant_message",
              turn_id: `turn-${lineNumber}`,
              call_id: `call-${lineNumber}`,
            },
            padding: "x".repeat(55),
          });
          return {
            lineNumber,
            byteLength: Buffer.byteLength(raw, "utf8"),
            raw,
            oversized: false,
          };
        },
      );
      const endLine = lines.at(-1)?.lineNumber ?? startLine - 1;
      sendJson(response, 200, {
        rollout: {
          revision: longRolloutRevision,
          totalLines: 65,
          totalBytes: 7800,
          startLine,
          endLine,
          pageSize: lines.length,
        },
        lines,
        nextLine: endLine < 65 ? endLine + 1 : null,
      });
      return;
    }
    const sourceLines = [keyed, discriminated, "{bad json", ""];
    const requestedLimit = Number(url.searchParams.get("limit") ?? "8");
    const lines = sourceLines
      .slice(startLine - 1, startLine - 1 + requestedLimit)
      .map((raw, index) => ({
        lineNumber: startLine + index,
        byteLength: Buffer.byteLength(raw, "utf8"),
        raw,
        oversized: false,
      }));
    const endLine = lines.at(-1)?.lineNumber ?? startLine - 1;
    sendJson(response, 200, {
      rollout: {
        revision: rolloutRevision,
        totalLines: 4,
        totalBytes: 256,
        startLine,
        endLine,
        pageSize: lines.length,
      },
      lines,
      nextLine: endLine < 4 ? endLine + 1 : null,
    });
    return;
  }
  if (view === "raw") {
    if (serverMode === "zeroRaw") {
      const raw = "😀".repeat(10);
      const offset = Number(url.searchParams.get("offset") ?? "0");
      sendJson(response, 200, {
        revision: "r".repeat(100),
        lineNumber: 1,
        byteLength: 40,
        offset,
        nextOffset: offset + Buffer.byteLength(raw),
        done: true,
        raw,
      });
      return;
    }
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const maxBytes = Number(url.searchParams.get("maxBytes") ?? "2048");
    const chunk = utf8Chunk(longSource, offset, maxBytes);
    sendJson(response, 200, {
      revision: rolloutRevision,
      lineNumber: Number(url.searchParams.get("line") ?? "1"),
      byteLength: Buffer.byteLength(longSource, "utf8"),
      offset,
      nextOffset: chunk.nextOffset,
      done: chunk.done,
      raw: chunk.selected,
    });
    return;
  }
  if (view === "search") {
    sendJson(response, 200, {
      revision: rolloutRevision,
      lineNumber: url.searchParams.get("q") === "needle" ? 2 : null,
    });
    return;
  }
  if (view === "sqlite") {
    const table = url.searchParams.get("table");
    if (serverMode === "blobPreviewBudget") {
      sendJson(response, 200, {
        source: "sqlite",
        database: "thread_history_1.sqlite",
        table,
        revision: "r".repeat(100),
        totalRows: 1,
        rows: [
          {
            rowRef: "row-ref-blob-preview",
            rowIndex: 1,
            fields: [
              {
                name: "payload",
                type: "blob",
                byteLength: shortBlobSource.byteLength,
                value: shortBlobSource.toString("base64"),
                encoding: "base64",
                truncated: false,
              },
            ],
            fieldsComplete: true,
          },
        ],
        nextCursor: null,
      });
      return;
    }
    sendJson(response, 200, {
      source: "sqlite",
      database: "thread_history_1.sqlite",
      table,
      revision: sqliteRevision,
      totalRows: 1,
      rows: [
        {
          rowRef: "row-ref-1",
          rowIndex: 1,
          fields: [
            {
              name: "thread_id",
              type: "text",
              byteLength: 8,
              value: "thread-1",
              encoding: "utf-8",
              truncated: false,
            },
            {
              name: "payload",
              type: "text",
              byteLength: 11,
              value: "hello world",
              encoding: "utf-8",
              truncated: true,
            },
          ],
          fieldsComplete: true,
        },
      ],
      nextCursor: null,
    });
    return;
  }
  if (view === "history-search") {
    sendJson(response, 200, {
      source: "sqlite",
      table: "thread_items",
      revision: sqliteRevision,
      rowIndex: 1,
      totalRows: 1,
      done: false,
    });
    return;
  }
  if (view === "sqlite-value") {
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const column = url.searchParams.get("column") ?? "payload";
    if (serverMode === "zeroSqlite") {
      const chunk = "😀".repeat(10);
      sendJson(response, 200, {
        source: "sqlite",
        database: "thread_history_1.sqlite",
        table: "thread_items",
        revision: "r".repeat(100),
        rowRef: "row-ref-1",
        column,
        type: "text",
        encoding: "utf-8",
        byteLength: 40,
        offset,
        nextOffset: offset + Buffer.byteLength(chunk),
        done: true,
        chunk,
      });
      return;
    }
    if (column === "blob") {
      const maxBytes = Number(url.searchParams.get("maxBytes") ?? "2048");
      const chunkBytes = blobSource.subarray(
        offset,
        Math.min(blobSource.length, offset + maxBytes),
      );
      const nextOffset = offset + chunkBytes.length;
      sendJson(response, 200, {
        source: "sqlite",
        database: "thread_history_1.sqlite",
        table: "thread_items",
        revision: sqliteRevision,
        rowRef: "row-ref-1",
        column,
        type: "blob",
        encoding: "base64",
        byteLength: blobSource.length,
        offset,
        nextOffset,
        done: nextOffset >= blobSource.length,
        chunk: chunkBytes.toString("base64"),
      });
      return;
    }
    const bytes = Buffer.from("SQLite value 🙂", "utf8");
    const maxBytes = Number(url.searchParams.get("maxBytes") ?? "2048");
    const chunkBytes = bytes.subarray(
      offset,
      Math.min(bytes.length, offset + maxBytes),
    );
    const nextOffset = offset + chunkBytes.length;
    sendJson(response, 200, {
      source: "sqlite",
      database: "thread_history_1.sqlite",
      table: "thread_items",
      revision: sqliteRevision,
      rowRef: "row-ref-1",
      column,
      type: "text",
      encoding: "utf-8",
      byteLength: bytes.length,
      offset,
      nextOffset,
      done: nextOffset >= bytes.length,
      chunk: chunkBytes.toString("utf8"),
    });
    return;
  }
  sendJson(response, 400, { error: "unknown view", code: "invalid_input" });
}

before(async () => {
  httpServer = createServer((request, response) => {
    void handleRequest(request, response);
  });
  httpServer.listen(0, "127.0.0.1");
  await once(httpServer, "listening");
  const address = httpServer.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (httpServer?.listening) {
    httpServer.close();
    await once(httpServer, "close");
  }
});

async function withMcpClient(run) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    cwd: packageDir,
    env: {
      ...process.env,
      CTV_MCP_SERVER_URL: baseUrl,
      CTV_MCP_TIMEOUT_MS: "10000",
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "trajectory-mcp-test", version: "0.1.0" });
  await client.connect(transport);
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

test("SDK initialization delivers a bounded server workflow without requiring an HTTP read", async () => {
  const requestsBefore = httpRequests.length;
  await withMcpClient(async (client) => {
    const instructions = client.getInstructions();
    assert.equal(typeof instructions, "string");
    assert.ok(instructions.length > 0);
    assert.ok(Buffer.byteLength(instructions) <= 4096);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 8);
    assert.equal(httpRequests.length, requestsBefore);
  });
});

test("filtered tools reject a server that silently ignores filters, and invalid types never reach HTTP", async () => {
  serverMode = "normal";
  await withMcpClient(async (client) => {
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
    const requestsBefore = httpRequests.length;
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
    assert.equal(httpRequests.length, requestsBefore);
  });
});

test("SDK stdio lists and calls all eight read-only tools against synthetic HTTP fixtures", async () => {
  serverMode = "normal";
  await withMcpClient(async (client) => {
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
    const toolByName = new Map(tools.tools.map((tool) => [tool.name, tool]));
    assert.equal(
      toolByName.get("search_rollout").inputSchema.properties.q.maxLength,
      256,
    );
    assert.equal(
      toolByName.get("search_sqlite_history").inputSchema.properties.q
        .maxLength,
      256,
    );
    assert.equal(
      toolByName.get("list_sessions").inputSchema.properties.q.maxLength,
      256,
    );
    assert.equal(
      toolByName.get("list_sessions").inputSchema.properties.cwd.maxLength,
      65536,
    );
    assert.equal(
      toolByName.get("read_sqlite_value").inputSchema.properties.column
        .maxLength,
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

    const listedRequestIndex = httpRequests.length;
    const listed = await client.callTool({
      name: "list_sessions",
      arguments: { limit: 20 },
    });
    assert.equal(listed.isError, undefined);
    assert.equal(listed.structuredContent.sessions[0].sessionRef, sessionRef);
    assert.equal(httpRequests[listedRequestIndex].method, "GET");
    assert.equal(
      httpRequests[listedRequestIndex].pathname,
      "/api/mcp/sessions",
    );

    const longCwd = "中".repeat(1500);
    const longCwdRequestIndex = httpRequests.length;
    const longCwdList = await client.callTool({
      name: "list_sessions",
      arguments: { cwd: longCwd },
    });
    assert.equal(longCwdList.isError, undefined);
    const longCwdRequest = httpRequests[longCwdRequestIndex];
    assert.equal(longCwdRequest.method, "POST");
    assert.equal(longCwdRequest.pathname, "/api/mcp/query");
    assert.equal(longCwdRequest.contentType, "application/json");
    assert.deepEqual(Object.keys(longCwdRequest.body).sort(), ["params"]);
    assert.equal(longCwdRequest.body.params.cwd, longCwd);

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
    assert.equal(
      overviewByRef.structuredContent.session.sessionRef,
      sessionRef,
    );

    const rollout = await client.callTool({
      name: "read_rollout",
      arguments: { sessionRef, revision: rolloutRevision, limit: 4 },
    });
    assert.equal(rollout.structuredContent.lines[0].eventType, "user_message");
    assert.equal(rollout.structuredContent.lines[0].turnId, "turn-keyed");
    assert.equal(rollout.structuredContent.lines[0].callId, "call-keyed");
    assert.equal(rollout.structuredContent.lines[1].eventType, "agent_message");
    assert.equal(
      rollout.structuredContent.lines[1].turnId,
      "turn-discriminator",
    );
    assert.equal(
      rollout.structuredContent.lines[1].callId,
      "call-discriminator",
    );
    assert.equal(rollout.structuredContent.lines[2].kind, "malformed_json");
    assert.equal(rollout.structuredContent.lines[3].kind, "empty_line");
    assert.equal(rollout.structuredContent.nextLine, null);

    serverMode = "largePage";
    const largePage = await client.callTool({
      name: "read_rollout",
      arguments: {
        sessionRef,
        revision: longRolloutRevision,
        line: 1,
        limit: 32,
      },
    });
    assert.equal(largePage.isError, undefined);
    assert.equal(largePage.structuredContent.revision, longRolloutRevision);
    assert.ok(largePage.structuredContent.lines.length > 0);
    assert.ok(largePage.structuredContent.lines.length <= 32);
    assert.equal(largePage.structuredContent.limitReducedForMcpBudget, true);
    assert.ok(largePage.structuredContent.pageSize < 32);
    assert.ok(
      Buffer.byteLength(
        JSON.stringify({
          content: largePage.content,
          structuredContent: largePage.structuredContent,
        }),
        "utf8",
      ) <= 16384,
    );
    assert.equal(
      largePage.structuredContent.nextLine,
      largePage.structuredContent.endLine + 1,
    );
    assert.equal(largePage.structuredContent.lines[0].lineNumber, 1);
    assert.ok(
      largePage.structuredContent.lines.some(
        (line) => line.rawOmittedForMcpBudget,
      ),
    );
    const continued = await client.callTool({
      name: "read_rollout",
      arguments: {
        sessionRef,
        revision: longRolloutRevision,
        line: largePage.structuredContent.nextLine,
        limit: 32,
      },
    });
    assert.equal(
      continued.structuredContent.lines[0].lineNumber,
      largePage.structuredContent.nextLine,
    );
    serverMode = "normal";

    const found = await client.callTool({
      name: "search_rollout",
      arguments: {
        sessionRef,
        revision: rolloutRevision,
        q: "needle",
        afterLine: 0,
      },
    });
    assert.equal(found.structuredContent.lineNumber, 2);
    assert.equal(found.structuredContent.done, false);
    const exhausted = await client.callTool({
      name: "search_rollout",
      arguments: {
        sessionRef,
        revision: rolloutRevision,
        q: "no-match",
        afterLine: 2,
      },
    });
    assert.equal(exhausted.structuredContent.lineNumber, null);
    assert.equal(exhausted.structuredContent.done, true);

    const raw = await client.callTool({
      name: "read_raw_line",
      arguments: {
        sessionRef,
        revision: rolloutRevision,
        line: 1,
        maxBytes: 4096,
      },
    });
    assert.ok(raw.structuredContent.raw.length > 0);
    assert.equal(raw.structuredContent.done, false);
    assert.equal(
      raw.structuredContent.nextOffset,
      Buffer.byteLength(raw.structuredContent.raw, "utf8"),
    );
    assert.ok(
      Buffer.byteLength(
        JSON.stringify({
          content: raw.content,
          structuredContent: raw.structuredContent,
        }),
        "utf8",
      ) <= 4096,
    );
    const resumed = await client.callTool({
      name: "read_raw_line",
      arguments: {
        sessionRef,
        revision: rolloutRevision,
        line: 1,
        offset: raw.structuredContent.nextOffset,
        maxBytes: 8192,
      },
    });
    assert.ok(resumed.structuredContent.raw.startsWith("🙂"));

    let offset = 0;
    let assembled = "";
    for (let page = 0; page < 20; page += 1) {
      const piece = await client.callTool({
        name: "read_raw_line",
        arguments: {
          sessionRef,
          revision: rolloutRevision,
          line: 1,
          offset,
          maxBytes: 2048,
        },
      });
      const value = piece.structuredContent;
      assert.ok(
        Buffer.byteLength(
          JSON.stringify({ content: piece.content, structuredContent: value }),
          "utf8",
        ) <= 2048,
      );
      assert.equal(value.offset, offset);
      assert.equal(
        value.nextOffset,
        offset + Buffer.byteLength(value.raw, "utf8"),
      );
      assembled += value.raw;
      offset = value.nextOffset;
      if (value.done) break;
    }
    assert.equal(assembled, longSource);

    const sqlite = await client.callTool({
      name: "read_sqlite",
      arguments: {
        sessionRef,
        table: "thread_items",
        revision: sqliteRevision,
      },
    });
    assert.equal(sqlite.structuredContent.rows[0].rowRef, "row-ref-1");
    assert.equal(sqlite.structuredContent.rows[0].fields[1].truncated, true);
    const history = await client.callTool({
      name: "search_sqlite_history",
      arguments: {
        sessionRef,
        revision: sqliteRevision,
        q: "hello",
        afterIndex: 0,
      },
    });
    assert.equal(history.structuredContent.rowIndex, 1);
    const value = await client.callTool({
      name: "read_sqlite_value",
      arguments: {
        sessionRef,
        table: "thread_items",
        revision: sqliteRevision,
        rowRef: "row-ref-1",
        column: "payload",
      },
    });
    assert.equal(value.structuredContent.chunk, "SQLite value 🙂");
    assert.equal(value.structuredContent.done, true);
    const longColumn = "名".repeat(2000);
    const longColumnRequestIndex = httpRequests.length;
    const longColumnValue = await client.callTool({
      name: "read_sqlite_value",
      arguments: {
        sessionRef,
        table: "thread_items",
        revision: sqliteRevision,
        rowRef: "row-ref-1",
        column: longColumn,
        maxBytes: 65536,
      },
    });
    assert.equal(longColumnValue.isError, undefined);
    assert.equal(longColumnValue.structuredContent.column, longColumn);
    const longColumnRequest = httpRequests[longColumnRequestIndex];
    assert.equal(longColumnRequest.method, "POST");
    assert.equal(longColumnRequest.pathname, "/api/mcp/query");
    assert.equal(longColumnRequest.contentType, "application/json");
    assert.deepEqual(Object.keys(longColumnRequest.body).sort(), [
      "params",
      "sessionRef",
    ]);
    assert.equal(longColumnRequest.body.sessionRef, sessionRef);
    assert.equal(longColumnRequest.body.params.column, longColumn);
    let blobOffset = 0;
    const blobChunks = [];
    for (let page = 0; page < 20; page += 1) {
      const result = await client.callTool({
        name: "read_sqlite_value",
        arguments: {
          sessionRef,
          table: "thread_items",
          revision: sqliteRevision,
          rowRef: "row-ref-1",
          column: "blob",
          offset: blobOffset,
          maxBytes: 2048,
        },
      });
      const current = result.structuredContent;
      assert.equal(current.encoding, "base64");
      assert.equal(current.offset, blobOffset);
      const bytes = Buffer.from(current.chunk, "base64");
      assert.equal(current.nextOffset, blobOffset + bytes.byteLength);
      blobChunks.push(bytes);
      blobOffset = current.nextOffset;
      if (current.done) break;
    }
    assert.deepEqual(Buffer.concat(blobChunks), blobSource);
    const invalidTable = await client.callTool({
      name: "read_sqlite",
      arguments: {
        sessionRef,
        table: "thread_items; DROP TABLE",
        revision: sqliteRevision,
      },
    });
    assert.equal(invalidTable.isError, true);
    assert.match(invalidTable.content[0].text, /table/i);
  });
});

test("stale revisions become actionable isError results and natural IDs must resolve uniquely", async () => {
  serverMode = "stale";
  await withMcpClient(async (client) => {
    const stale = await client.callTool({
      name: "read_rollout",
      arguments: { sessionRef, revision: rolloutRevision, line: 1 },
    });
    assert.equal(stale.isError, true);
    assert.equal(toolError(stale).code, "stale_revision");
    assert.match(toolError(stale).recovery, /get_session/);
    const missing = await client.callTool({
      name: "get_session",
      arguments: { sessionId: "missing" },
    });
    assert.equal(missing.isError, true);
    assert.equal(toolError(missing).code, "not_found");
    serverMode = "ambiguous";
    const ambiguous = await client.callTool({
      name: "get_session",
      arguments: { sessionId: summary.sessionId },
    });
    assert.equal(ambiguous.isError, true);
    assert.equal(toolError(ambiguous).code, "ambiguous_session");
    assert.equal(toolError(ambiguous).details.candidates.length, 2);
  });
  serverMode = "normal";
});

test("HTTP client rejects remote, credentialed, and path-bearing base URLs", () => {
  for (const base of [
    "https://example.com",
    "http://user@127.0.0.1:4317",
    "http://127.0.0.1:4317/api",
    "http://127.0.0.1:4317/../api/..",
    "http://127.0.0.1:70000",
  ]) {
    assert.throws(() => new TrajectoryApiClient({ baseUrl: base }), {
      code: "invalid_server_url",
    });
  }
});

test("redirects are rejected, HTTP budget errors retain their code, and body-read timeouts/cancellation are classified", async () => {
  const longQuery = { cwd: "中".repeat(1500), maxBytes: 2048 };
  serverMode = "redirect";
  const redirectRequestIndex = httpRequests.length;
  await assert.rejects(
    () =>
      new TrajectoryApiClient({ baseUrl, timeoutMs: 1000 }).listSessions(
        longQuery,
      ),
    { code: "redirect_rejected" },
  );
  assert.equal(httpRequests[redirectRequestIndex].method, "POST");
  serverMode = "budget";
  const budgetRequestIndex = httpRequests.length;
  await assert.rejects(
    () =>
      new TrajectoryApiClient({ baseUrl, timeoutMs: 1000 }).listSessions(
        longQuery,
      ),
    { code: "budget_too_small" },
  );
  assert.equal(httpRequests[budgetRequestIndex].method, "POST");
  serverMode = "partial";
  const timeoutRequestIndex = httpRequests.length;
  await assert.rejects(
    () =>
      new TrajectoryApiClient({ baseUrl, timeoutMs: 1000 }).listSessions(
        longQuery,
      ),
    { code: "server_timeout" },
  );
  assert.equal(httpRequests[timeoutRequestIndex].method, "POST");
  const controller = new AbortController();
  const cancelRequestIndex = httpRequests.length;
  const pending = new TrajectoryApiClient({
    baseUrl,
    timeoutMs: 5000,
  }).listSessions(longQuery, controller.signal);
  setTimeout(() => controller.abort(), 40);
  await assert.rejects(pending, { code: "request_cancelled" });
  assert.equal(httpRequests[cancelRequestIndex].method, "POST");
  serverMode = "normal";
});

test("POST body size is checked locally before any HTTP request", async () => {
  let requests = 0;
  const client = new TrajectoryApiClient({
    baseUrl,
    fetcher: async () => {
      requests += 1;
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  await assert.rejects(
    () =>
      client.sqliteValue(
        sessionRef,
        "thread_items",
        sqliteRevision,
        "row-ref-1",
        "😀".repeat(140000),
        0,
        2048,
      ),
    { code: "request_too_large" },
  );
  assert.equal(requests, 0);
});

test("HTTP reads use a finite concurrency limit and bounded queue", async () => {
  let active = 0;
  let peak = 0;
  const releaseWaiters = [];
  const fetcher = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => releaseWaiters.push(resolve));
    active -= 1;
    return new Response(
      JSON.stringify({ sessions: [summary], total: 1, nextCursor: null }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const client = new TrajectoryApiClient({
    baseUrl,
    timeoutMs: 5000,
    fetcher,
    maxConcurrent: 2,
    maxQueue: 1,
  });
  const first = client.listSessions({ maxBytes: 2048 });
  const second = client.listSessions({ maxBytes: 2048 });
  const third = client.listSessions({ maxBytes: 2048 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peak, 2);
  await assert.rejects(client.listSessions({ maxBytes: 2048 }), {
    code: "server_busy",
  });
  releaseWaiters.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  while (releaseWaiters.length > 0) releaseWaiters.shift()();
  await Promise.all([first, second, third]);
  assert.equal(peak, 2);
});

test("small byte budgets never return zero-progress UTF-8 chunks and BLOB previews stay canonical base64", async () => {
  await withMcpClient(async (client) => {
    serverMode = "zeroRaw";
    const raw = await client.callTool({
      name: "read_raw_line",
      arguments: {
        sessionRef: "s".repeat(721),
        revision: "r".repeat(100),
        line: 1,
        maxBytes: 2048,
      },
    });
    if (raw.isError) {
      assert.equal(toolError(raw).code, "budget_too_small");
    } else {
      assert.ok(raw.structuredContent.raw.length > 0);
      assert.ok(
        raw.structuredContent.nextOffset > raw.structuredContent.offset,
      );
    }

    serverMode = "zeroSqlite";
    const value = await client.callTool({
      name: "read_sqlite_value",
      arguments: {
        sessionRef: "s".repeat(601),
        table: "thread_items",
        revision: "r".repeat(100),
        rowRef: "row-ref-1",
        column: "payload",
        maxBytes: 2048,
      },
    });
    if (value.isError) {
      assert.equal(toolError(value).code, "budget_too_small");
    } else {
      assert.ok(value.structuredContent.chunk.length > 0);
      assert.ok(
        value.structuredContent.nextOffset > value.structuredContent.offset,
      );
    }

    serverMode = "blobPreviewBudget";
    const page = await client.callTool({
      name: "read_sqlite",
      arguments: {
        sessionRef: "s".repeat(469),
        table: "thread_items",
        revision: "r".repeat(100),
        maxBytes: 2048,
      },
    });
    assert.equal(page.isError, undefined);
    const field = page.structuredContent.rows[0].fields[0];
    assert.equal(field.encoding, "base64");
    assert.ok(field.value.length > 0);
    assert.equal(
      Buffer.from(field.value, "base64").toString("base64"),
      field.value,
    );
    assert.deepEqual(
      Buffer.from(field.value, "base64"),
      shortBlobSource.subarray(
        0,
        Buffer.from(field.value, "base64").byteLength,
      ),
    );
  });
  serverMode = "normal";
});
