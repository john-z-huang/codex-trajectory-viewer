import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixtures/filter-source.js";

test("stdio rollout筛选跨稀疏窗口并保留原始行号和类型", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.sessionRef,
    revision: f.revision,
    includeTypes: ["user", "assistant"],
  };
  const first = await f.call("read_rollout", args);
  assert.equal(first.lines.length, 0);
  assert.equal(first.done, false);
  assert.equal(first.scan.scanLimited, true);
  assert.ok(first.nextLine > 1);
  const second = await f.call("read_rollout", {
    ...args,
    line: first.nextLine,
  });
  assert.deepEqual(
    second.lines.map((line) => line.lineNumber),
    [f.userLine, f.assistantLine],
  );
  assert.deepEqual(
    second.lines.map((line) => line.filterType),
    ["user/message", "assistant/event"],
  );
  assert.equal(second.done, true);
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio rollout排除筛选优先，空包含集合返回空终页", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.sessionRef,
    revision: f.revision,
    line: f.userLine,
  };
  const excluded = await f.call("read_rollout", {
    ...args,
    includeTypes: ["user", "assistant", "tool-call"],
    excludeTypes: ["assistant"],
  });
  assert.deepEqual(
    excluded.lines.map((line) => line.lineNumber),
    [f.userLine, f.toolLine],
  );
  const none = await f.call("read_rollout", { ...args, includeTypes: [] });
  assert.equal(none.lines.length, 0);
  assert.equal(none.done, true);
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio rollout搜索跨稀疏窗口，原始行读取不受筛选影响", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.sessionRef,
    revision: f.revision,
    q: "needle",
    includeTypes: ["user"],
  };
  const first = await f.call("search_rollout", args);
  assert.equal(first.lineNumber, null);
  assert.equal(first.done, false);
  const found = await f.call("search_rollout", {
    ...args,
    afterLine: first.nextAfterLine,
  });
  assert.equal(found.lineNumber, f.userLine);
  assert.equal(found.filterType, "user/message");
  const raw = await f.call("read_raw_line", {
    sessionRef: f.sessionRef,
    revision: f.revision,
    line: 2,
  });
  assert.match(raw.raw, /token_count/);
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio SQLite续页游标绑定筛选，拒绝替换包含类型", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.sessionRef,
    revision: f.tableRevision,
    table: "thread_items",
    includeTypes: ["messages"],
    maxBytes: 4096,
  };
  const page = await f.call("read_sqlite", args);
  assert.equal(page.rows.length, 0);
  assert.equal(page.scan.scanLimited, true);
  assert.ok(page.nextCursor);
  const mismatched = await f.client.callTool({
    name: "read_sqlite",
    arguments: { ...args, cursor: page.nextCursor, includeTypes: ["tools"] },
  });
  assert.equal(mismatched.isError, true);
  assert.equal(
    JSON.parse(mismatched.content[0].text).error.code,
    "invalid_cursor",
  );
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio SQLite筛选跨稀疏窗口并保留拆分字段的原始rowIndex", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.sessionRef,
    revision: f.tableRevision,
    table: "thread_items",
    includeTypes: ["messages"],
    maxBytes: 4096,
  };
  let page = await f.call("read_sqlite", args);
  const rows = [];
  for (let attempt = 0; page.nextCursor && attempt < 20; attempt++) {
    page = await f.call("read_sqlite", { ...args, cursor: page.nextCursor });
    rows.push(...page.rows);
  }
  assert.equal(page.nextCursor, null);
  assert.deepEqual([...new Set(rows.map((row) => row.rowIndex))], [521, 522]);
  assert.ok(
    rows.every((row) =>
      ["userMessage", "agentMessage"].includes(row.filterType),
    ),
  );
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio SQLite历史筛选搜索跨窗口并提供命中行直读游标", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.sessionRef,
    revision: f.tableRevision,
    q: "needle",
    includeTypes: ["messages"],
  };
  const first = await f.call("search_sqlite_history", args);
  assert.equal(first.rowIndex, null);
  assert.equal(first.done, false);
  const match = await f.call("search_sqlite_history", {
    ...args,
    afterIndex: first.nextAfterIndex,
  });
  assert.equal(match.rowIndex, 521);
  assert.equal(match.filterType, "userMessage");
  assert.equal(typeof match.readCursor, "string");
  const directHit = await f.call("read_sqlite", {
    sessionRef: f.sessionRef,
    revision: f.tableRevision,
    table: "thread_items",
    includeTypes: ["messages"],
    cursor: match.readCursor,
    maxBytes: 8192,
    limit: 1,
  });
  assert.equal(directHit.rows[0].rowIndex, match.rowIndex);
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio SQLite末尾搜索命中仍提供可用直读游标", async (t) => {
  const f = await fixture(t);
  const args = { sessionRef: f.sessionRef, revision: f.tableRevision };
  const match = await f.call("search_sqlite_history", {
    ...args,
    q: "needle unknown",
  });
  assert.equal(match.rowIndex, 524);
  assert.equal(match.done, true);
  const hit = await f.call("read_sqlite", {
    ...args,
    table: "thread_items",
    cursor: match.readCursor,
    limit: 1,
  });
  assert.equal(hit.rows[0].rowIndex, 524);
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio SQLite calls筛选识别JSON中最终出现的工具类型", async (t) => {
  const f = await fixture(t);
  const args = {
    sessionRef: f.sessionRef,
    revision: f.tableRevision,
    table: "thread_items",
    includeTypes: ["calls"],
  };
  const first = await f.call("read_sqlite", args);
  assert.equal(first.rows.length, 0);
  const next = await f.call("read_sqlite", {
    ...args,
    cursor: first.nextCursor,
  });
  assert.deepEqual(
    next.rows.map((row) => row.rowIndex),
    [523],
  );
  assert.equal(next.rows[0].filterType, "mcpToolCall");
  assert.deepEqual(await f.hashSources(), f.before);
});

test("stdio拒绝未知rollout类型及非历史表上的筛选参数", async (t) => {
  const f = await fixture(t);
  const invalid = await f.client.callTool({
    name: "read_rollout",
    arguments: {
      sessionRef: f.sessionRef,
      revision: f.revision,
      includeTypes: ["typo"],
    },
  });
  assert.equal(invalid.isError, true);
  const revision = f.overview.sqlite.find(
    (source) => source.table === "threads",
  ).revision;
  const wrongTable = await f.client.callTool({
    name: "read_sqlite",
    arguments: {
      sessionRef: f.sessionRef,
      revision,
      table: "threads",
      excludeTypes: [],
    },
  });
  assert.equal(wrongTable.isError, true);
  assert.equal(
    JSON.parse(wrongTable.content[0].text).error.code,
    "invalid_input",
  );
  assert.deepEqual(await f.hashSources(), f.before);
});
