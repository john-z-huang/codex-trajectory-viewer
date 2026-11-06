/**
 * 使用隔离合成数据验证 analysis sqlite history-search 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fixture } from "../fixtures/sparse-fixture.js";
/**
 * 验证readCursor直接定位筛选后的原行并保留原rowIndex。
 */
test("readCursor直接定位筛选后的原行并保留原rowIndex", async (t) => {
  const f = await fixture(t);
  const before = await f.hashes();
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
    afterIndex: 500,
  };
  const found = await f.get(f.ref, search);
  assert.equal(found.status, 200);
  assert.equal(found.body.rowIndex, 550);
  assert.equal(found.body.done, false);
  assert.ok(found.body.readCursor);
  const page = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["messages"]',
    excludeTypes: '["agentMessage"]',
    cursor: found.body.readCursor,
    limit: 1,
  };
  const matched = await f.get(f.ref, page);
  assert.equal(matched.status, 200, JSON.stringify(matched.body));
  assert.equal(matched.body.rows[0].rowIndex, 550);
  assert.equal(matched.body.rows[0].filterType, "userMessage");
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证readCursor不能用于不同有效筛选。
 */
test("readCursor不能用于不同有效筛选", async (t) => {
  const f = await fixture(t);
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
    afterIndex: 500,
  };
  const found = await f.get(f.ref, search);
  const page = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["messages"]',
    excludeTypes: '["agentMessage"]',
    cursor: found.body.readCursor,
    limit: 1,
  };
  assert.equal(
    (
      await f.get(f.ref, {
        ...page,
        includeTypes: '["agentMessage"]',
        excludeTypes: "[]",
      })
    ).status,
    400,
  );
});
/**
 * 验证readCursor不能用于其他会话和版本。
 */
test("readCursor不能用于其他会话和版本", async (t) => {
  const f = await fixture(t);
  await writeFile(
    path.join(f.home, "sessions/other.jsonl"),
    JSON.stringify({
      type: "session_meta",
      payload: { id: "other-filter-thread" },
    }) + "\n",
  );
  const other = (await f.get("", {})).body.sessions.find(
    (session) => session.sessionId === "other-filter-thread",
  );
  const before = await f.hashes();
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
    afterIndex: 500,
  };
  const found = await f.get(f.ref, search);
  const page = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["messages"]',
    excludeTypes: '["agentMessage"]',
    cursor: found.body.readCursor,
    limit: 1,
  };
  assert.equal((await f.get(other.sessionRef, page)).status, 400);
  assert.equal(
    (await f.get(f.ref, { ...page, revision: "different-revision" })).status,
    400,
  );
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证readCursor不能跨表使用。
 */
test("readCursor不能跨表使用", async (t) => {
  const f = await fixture(t);
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
    afterIndex: 500,
  };
  const found = await f.get(f.ref, search);
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_turns",
        revision: f.sqliteRevision,
        cursor: found.body.readCursor,
      })
    ).status,
    400,
  );
});
/**
 * 验证末行done为true时仍有可读取的readCursor。
 */
test("末行done为true时仍有可读取的readCursor", async (t) => {
  const f = await fixture(t);
  const last = await f.get(f.ref, {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle 620",
  });
  assert.equal(last.body.rowIndex, 620);
  assert.equal(last.body.done, true);
  assert.ok(last.body.readCursor);
  const lastPage = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    cursor: last.body.readCursor,
    limit: 1,
  });
  assert.equal(lastPage.status, 200);
  assert.equal(lastPage.body.rows[0].rowIndex, 620);
  assert.equal(lastPage.body.nextCursor, null);
});
/**
 * 验证筛选搜索末行done仍提供同筛选可用的readCursor。
 */
test("筛选搜索末行done仍提供同筛选可用的readCursor", async (t) => {
  const f = await fixture(t);
  const filteredLast = await f.get(f.ref, {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle 620",
    includeTypes: '["agentMessage"]',
    afterIndex: 600,
  });
  assert.equal(filteredLast.body.rowIndex, 620);
  assert.equal(filteredLast.body.done, true);
  assert.ok(filteredLast.body.readCursor);
  const filteredLastPage = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["agentMessage"]',
    cursor: filteredLast.body.readCursor,
    limit: 1,
  });
  assert.equal(filteredLastPage.status, 200);
  assert.equal(filteredLastPage.body.rows[0].rowIndex, 620);
});
/**
 * 验证没有命中的搜索不返回readCursor。
 */
test("没有命中的搜索不返回readCursor", async (t) => {
  const f = await fixture(t);
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
    afterIndex: 500,
  };
  const absent = await f.get(f.ref, { ...search, afterIndex: 620 });
  assert.equal(absent.body.rowIndex, null);
  assert.equal(Object.hasOwn(absent.body, "readCursor"), false);
  const missing = await f.get(f.ref, {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "not present",
  });
  assert.equal(Object.hasOwn(missing.body, "readCursor"), false);
});
