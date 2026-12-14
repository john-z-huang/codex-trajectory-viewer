/**
 * 使用隔离合成数据验证 analysis sqlite filtering 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/sparse-fixture.js";
/**
 * 验证SQLite稀疏筛选跨500原行继续且cursor绑定有效筛选。
 */
test("SQLite稀疏筛选跨500原行继续且cursor绑定有效筛选", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const params = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["userMessage"]',
    maxBytes: 4096,
  };
  const empty = await f.get(f.ref, params);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.body.rows.length, 0);
  assert.ok(empty.body.nextCursor);
  assert.deepEqual(empty.body.scan, {
    scanned: 500,
    scanLimit: 500,
    scanLimited: true,
  });
  const match = await f.get(f.ref, {
    ...params,
    cursor: empty.body.nextCursor,
  });
  assert.equal(match.status, 200);
  assert.equal(match.body.rows[0].rowIndex, 550);
  assert.equal(match.body.rows[0].filterType, "userMessage");
  assert.equal(match.body.totalRows, 620);
  assert.equal(match.body.nextCursor, null);
  assert.equal(
    (
      await f.get(f.ref, {
        ...params,
        includeTypes: '["agentMessage"]',
        cursor: empty.body.nextCursor,
      })
    ).status,
    400,
  );
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证筛选行的字段引用可全文读取，非历史表拒绝类型筛选。
 */
test("筛选行的字段引用可全文读取，非历史表拒绝类型筛选", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const params = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["userMessage"]',
    maxBytes: 4096,
  };
  const empty = await f.get(f.ref, params);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.body.rows.length, 0);
  assert.ok(empty.body.nextCursor);
  assert.deepEqual(empty.body.scan, {
    scanned: 500,
    scanLimit: 500,
    scanLimited: true,
  });
  const match = await f.get(f.ref, {
    ...params,
    cursor: empty.body.nextCursor,
  });
  const raw = await f.get(f.ref, {
    view: "sqlite-value",
    table: "thread_items",
    revision: f.sqliteRevision,
    rowRef: match.body.rows[0].rowRef,
    column: "content",
  });
  assert.equal(raw.body.chunk, "needle 550");
  assert.equal(
    (
      await f.get(f.ref, {
        ...params,
        table: "thread_turns",
        includeTypes: "[]",
      })
    ).status,
    400,
  );
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证有效all筛选与无参数cursor等价，其他有效集合不能复用。
 */
test("有效all筛选与无参数cursor等价，其他有效集合不能复用", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const params = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["userMessage"]',
    maxBytes: 4096,
  };
  const all = await f.get(f.ref, {
    ...params,
    includeTypes: '["messages","reasoning","subAgentActivity","tools","other"]',
    limit: 1,
  });
  assert.ok(all.body.nextCursor);
  const equivalent = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    cursor: all.body.nextCursor,
    limit: 1,
  });
  assert.equal(equivalent.status, 200, JSON.stringify(equivalent.body));
  const old = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    limit: 1,
  });
  assert.equal(
    (
      await f.get(f.ref, {
        ...params,
        includeTypes:
          '["messages","reasoning","subAgentActivity","tools","other"]',
        cursor: old.body.nextCursor,
      })
    ).status,
    200,
  );
  assert.deepEqual(await f.hashes(), before);
});
