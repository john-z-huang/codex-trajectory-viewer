import test from "node:test";
import assert from "node:assert/strict";
import * as schemas from "../../../trajectory-mcp/dist/trajectory/index.js";
import { fixture } from "./fixtures/analysis-source.js";

test("真实 SDK 发现八个只读 tools，并通过列表和详情解析同一合成会话", async (t) => {
  const f = await fixture(t);
  const { tools } = await f.client.listTools();
  const list = await f.call("list_sessions", { q: "", maxBytes: 16384 });
  assert.equal(tools.length, 8);
  assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint));
  assert.equal(list.total, 1);
  assert.equal(f.overview.session.sessionRef, list.sessions[0].sessionRef);
  assert.ok(f.overview.sqlite.every((table) => table.available));
  assert.ok(Object.keys(f.before).some((name) => name.endsWith("-shm")));
  assert.ok(Object.keys(f.before).some((name) => name.endsWith("-wal")));
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

test("stdio rollout分页保留keyed事件、损坏行及原始物理位置", async (t) => {
  const f = await fixture(t);
  let nextLine = 1;
  const lines = [];
  while (nextLine !== null) {
    const page = await f.call("read_rollout", {
      sessionRef: f.ref,
      revision: f.revision,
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
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

test("stdio原始行按UTF-8字节续读重建完整Unicode正文", async (t) => {
  const f = await fixture(t);
  let offset = 0,
    full = "";
  while (true) {
    const raw = await f.call("read_raw_line", {
      sessionRef: f.ref,
      revision: f.revision,
      line: 3,
      offset,
      maxBytes: 4096,
    });
    full += raw.raw;
    if (raw.done) break;
    assert.ok(raw.nextOffset > offset);
    offset = raw.nextOffset;
  }
  assert.equal(full, f.rawLine);
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

test("stdio rollout字面搜索返回原始行并在末尾终止", async (t) => {
  const f = await fixture(t);
  const args = { sessionRef: f.ref, revision: f.revision, q: "keyed match" };
  assert.equal((await f.call("search_rollout", args)).lineNumber, 2);
  assert.equal(
    (await f.call("search_rollout", { ...args, afterLine: 2 })).lineNumber,
    null,
  );
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

test("stdio SQLite分页与历史搜索共享原始行定位并在末尾终止", async (t) => {
  const f = await fixture(t);
  const table = await f.call("read_sqlite", {
    sessionRef: f.ref,
    revision: f.itemRevision,
    table: "thread_items",
    limit: 1,
    maxBytes: 16384,
  });
  assert.equal(table.totalRows, 1);
  const args = {
    sessionRef: f.ref,
    revision: f.itemRevision,
    q: "SQLite needle",
  };
  assert.equal((await f.call("search_sqlite_history", args)).rowIndex, 1);
  assert.equal(
    (await f.call("search_sqlite_history", { ...args, afterIndex: 1 }))
      .rowIndex,
    null,
  );
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

test("stdio SQLite正文和BLOB分块保留编码、字节偏移和完整内容", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.ref,
    revision: f.itemRevision,
    table: "thread_items",
  };
  const table = await f.call("read_sqlite", {
    ...args,
    limit: 1,
    maxBytes: 16384,
  });
  const rowRef = table.rows[0].rowRef;
  for (const [column, expected] of [
    ["content", Buffer.from(f.content)],
    ["binary", f.blob],
  ]) {
    let offset = 0;
    const chunks = [];
    while (true) {
      const value = await f.call("read_sqlite_value", {
        ...args,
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
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

async function request(baseUrl, suffix, params, schema) {
  const response = await fetch(
    baseUrl + "/api/mcp/sessions" + suffix + "?" + new URLSearchParams(params),
  );
  assert.equal(response.status, 200);
  return schema.parse(await response.json());
}

test("真实HTTP会话和rollout响应通过MCP公开schema校验", async (t) => {
  const f = await fixture(t);
  await request(f.baseUrl, "", {}, schemas.SessionListSchema);
  await request(
    f.baseUrl,
    "/" + f.ref,
    { view: "overview" },
    schemas.OverviewSchema,
  );
  await request(
    f.baseUrl,
    "/" + f.ref,
    { view: "page", revision: f.revision },
    schemas.RolloutPageSchema,
  );
  await request(
    f.baseUrl,
    "/" + f.ref,
    { view: "raw", revision: f.revision, line: 1 },
    schemas.RolloutRawSchema,
  );
  await request(
    f.baseUrl,
    "/" + f.ref,
    { view: "search", revision: f.revision, q: "keyed" },
    schemas.RolloutSearchSchema,
  );
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

test("真实HTTP SQLite页面、值和搜索通过MCP公开schema校验", async (t) => {
  const f = await fixture(t);
  const params = { revision: f.itemRevision, table: "thread_items" };
  const table = await request(
    f.baseUrl,
    "/" + f.ref,
    { ...params, view: "sqlite" },
    schemas.SqlitePageSchema,
  );
  await request(
    f.baseUrl,
    "/" + f.ref,
    {
      ...params,
      view: "sqlite-value",
      rowRef: table.rows[0].rowRef,
      column: "content",
    },
    schemas.SqliteValueSchema,
  );
  await request(
    f.baseUrl,
    "/" + f.ref,
    { view: "history-search", revision: f.itemRevision, q: "needle" },
    schemas.HistorySearchSchema,
  );
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});

test("stdio拒绝未允许的SQLite表且不修改来源包括WAL与SHM", async (t) => {
  const f = await fixture(t);
  const invalid = await f.client.callTool({
    name: "read_sqlite",
    arguments: {
      sessionRef: f.ref,
      revision: f.itemRevision,
      table: "sqlite_master",
    },
  });
  assert.equal(invalid.isError, true);
  assert.deepEqual(await f.hashSources(), f.before);
  assert.equal(f.stderr, "");
});
