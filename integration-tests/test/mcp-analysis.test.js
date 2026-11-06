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
import * as schemas from "../../trajectory-mcp/dist/schemas.js";

const entry = fileURLToPath(
  new URL("../../trajectory-mcp/dist/index.js", import.meta.url),
);

test("真实SDK stdio连接现有HTTP Server，8个只读tools闭环并保持合成JSONL/SQLite/WAL/SHM不变", async (t) => {
  const temp = await mkdtemp(
    path.join(os.tmpdir(), "ctv-mcp-sdk-integration-"),
  );
  const home = path.join(temp, "codex"),
    sqliteHome = path.join(temp, "sqlite");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(sqliteHome);
  const rawLine = JSON.stringify({
    type: "event_msg",
    payload: {
      type: "agent_message",
      turn_id: "turn-1",
      message: '真😀"\\\n'.repeat(3000),
    },
  });
  const source = path.join(home, "sessions/synthetic.jsonl");
  await writeFile(
    source,
    [
      JSON.stringify({
        type: "session_meta",
        payload: { id: "sdk-synthetic", cwd: "/synthetic/sdk" },
      }),
      JSON.stringify({
        type: "event_msg",
        payload: { user_message: { message: "keyed match" } },
      }),
      rawLine,
      "{broken",
      "",
    ].join("\n"),
  );
  const state = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
  state.exec(
    "CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT); INSERT INTO threads VALUES ('sdk-synthetic','SDK synthetic','/synthetic/sdk')",
  );
  state.close();
  const history = new DatabaseSync(
    path.join(sqliteHome, "thread_history_1.sqlite"),
  );
  // Keep WAL and SHM live throughout all reads. Only this fixture writer opens the source.
  history.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT); CREATE TABLE thread_items(turn_id TEXT,rollout_ordinal INTEGER,content TEXT,binary BLOB); INSERT INTO thread_turns VALUES ('sdk-synthetic','turn-1');",
  );
  const content = 'SQLite needle 😀"\\\n'.repeat(1400),
    blob = Buffer.from(Array.from({ length: 8000 }, (_, i) => i % 256));
  history
    .prepare("INSERT INTO thread_items VALUES(?,?,?,?)")
    .run("turn-1", 1, content, blob);
  const goals = new DatabaseSync(path.join(sqliteHome, "goals_1.sqlite"));
  goals.exec(
    "CREATE TABLE thread_goals(thread_id TEXT,content TEXT); INSERT INTO thread_goals VALUES('sdk-synthetic','goal')",
  );
  goals.close();
  const app = createAppServer({ home, sqliteHome });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${app.address().port}`;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: { ...process.env, CTV_MCP_SERVER_URL: baseUrl },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => {
    stderr += chunk;
  });
  const client = new Client({
    name: "synthetic-integration",
    version: "1.0.0",
  });
  t.after(async () => {
    await client.close();
    await new Promise((resolve) => app.close(resolve));
    history.close();
    await rm(temp, { recursive: true, force: true });
  });
  const hashSources = async () => {
    const result = {};
    for (const dir of [home, path.join(home, "sessions"), sqliteHome])
      for (const entry of await readdir(dir, { withFileTypes: true }))
        if (entry.isFile())
          result[path.join(dir, entry.name)] = createHash("sha256")
            .update(await readFile(path.join(dir, entry.name)))
            .digest("hex");
    return result;
  };
  const before = await hashSources();
  assert.ok(Object.keys(before).some((name) => name.endsWith("-shm")));
  assert.ok(Object.keys(before).some((name) => name.endsWith("-wal")));
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint));
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result));
    assert.ok(result.structuredContent);
    assert.ok(
      Buffer.byteLength(JSON.stringify(result)) <= (args.maxBytes ?? 16384),
    );
    return result.structuredContent;
  };
  const list = await call("list_sessions", { q: "", maxBytes: 16384 });
  assert.equal(list.total, 1);
  const ref = list.sessions[0].sessionRef;
  const overview = await call("get_session", {
    sessionId: "sdk-synthetic",
    maxBytes: 16384,
  });
  assert.equal(overview.session.sessionRef, ref);
  assert.ok(overview.sqlite.every((table) => table.available));
  const revision = overview.rollout.revision,
    itemRevision = overview.sqlite.find(
      (table) => table.table === "thread_items",
    ).revision;
  let nextLine = 1,
    lines = [];
  while (nextLine !== null) {
    const page = await call("read_rollout", {
      sessionRef: ref,
      revision,
      line: nextLine,
      limit: 2,
      maxBytes: 16384,
    });
    lines.push(...page.lines);
    nextLine = page.nextLine;
  }
  assert.deepEqual(
    lines.map((line) => line.lineNumber),
    [1, 2, 3, 4],
  );
  assert.equal(lines[1].eventType, "user_message");
  assert.equal(lines[3].kind, "malformed_json");
  assert.equal(lines[2].rawAvailable, true);
  let offset = 0,
    full = "";
  while (true) {
    const raw = await call("read_raw_line", {
      sessionRef: ref,
      revision,
      line: 3,
      offset,
      maxBytes: 4096,
    });
    full += raw.raw;
    if (raw.done) break;
    assert.ok(raw.nextOffset > offset);
    offset = raw.nextOffset;
  }
  assert.equal(full, rawLine);
  assert.equal(
    (
      await call("search_rollout", {
        sessionRef: ref,
        revision,
        q: "keyed match",
      })
    ).lineNumber,
    2,
  );
  assert.equal(
    (
      await call("search_rollout", {
        sessionRef: ref,
        revision,
        q: "keyed match",
        afterLine: 2,
      })
    ).lineNumber,
    null,
  );
  const table = await call("read_sqlite", {
    sessionRef: ref,
    revision: itemRevision,
    table: "thread_items",
    limit: 1,
    maxBytes: 16384,
  });
  assert.equal(table.totalRows, 1);
  const rowRef = table.rows[0].rowRef;
  assert.equal(
    (
      await call("search_sqlite_history", {
        sessionRef: ref,
        revision: itemRevision,
        q: "SQLite needle",
      })
    ).rowIndex,
    1,
  );
  assert.equal(
    (
      await call("search_sqlite_history", {
        sessionRef: ref,
        revision: itemRevision,
        q: "SQLite needle",
        afterIndex: 1,
      })
    ).rowIndex,
    null,
  );
  for (const [column, expected] of [
    ["content", Buffer.from(content)],
    ["binary", blob],
  ]) {
    let offset = 0,
      chunks = [];
    while (true) {
      const value = await call("read_sqlite_value", {
        sessionRef: ref,
        revision: itemRevision,
        table: "thread_items",
        rowRef,
        column,
        offset,
        maxBytes: 8192,
      });
      chunks.push(
        Buffer.from(
          value.chunk,
          value.encoding === "base64" ? "base64" : "utf8",
        ),
      );
      if (value.done) break;
      assert.ok(value.nextOffset > offset);
      offset = value.nextOffset;
    }
    assert.deepEqual(Buffer.concat(chunks), expected);
  }
  // Independently validate every HTTP response shape against the MCP package's own validators.
  const request = async (suffix, params, schema) => {
    const response = await fetch(
      baseUrl +
        "/api/mcp/sessions" +
        suffix +
        "?" +
        new URLSearchParams(params),
    );
    assert.equal(response.status, 200);
    return schema.parse(await response.json());
  };
  await request("", {}, schemas.SessionListSchema);
  await request("/" + ref, { view: "overview" }, schemas.OverviewSchema);
  await request(
    "/" + ref,
    { view: "page", revision },
    schemas.RolloutPageSchema,
  );
  await request(
    "/" + ref,
    { view: "raw", revision, line: 1 },
    schemas.RolloutRawSchema,
  );
  await request(
    "/" + ref,
    { view: "search", revision, q: "keyed" },
    schemas.RolloutSearchSchema,
  );
  await request(
    "/" + ref,
    { view: "sqlite", revision: itemRevision, table: "thread_items" },
    schemas.SqlitePageSchema,
  );
  await request(
    "/" + ref,
    {
      view: "sqlite-value",
      revision: itemRevision,
      table: "thread_items",
      rowRef,
      column: "content",
    },
    schemas.SqliteValueSchema,
  );
  await request(
    "/" + ref,
    { view: "history-search", revision: itemRevision, q: "needle" },
    schemas.HistorySearchSchema,
  );
  const invalid = await client.callTool({
    name: "read_sqlite",
    arguments: {
      sessionRef: ref,
      revision: itemRevision,
      table: "sqlite_master",
    },
  });
  assert.equal(invalid.isError, true);
  assert.deepEqual(
    await hashSources(),
    before,
    "All source bytes and source directory file lists must remain unchanged, including WAL/SHM",
  );
  assert.equal(
    stderr,
    "",
    "stdio protocol output and stderr must stay free of session data and diagnostics on success",
  );
});
