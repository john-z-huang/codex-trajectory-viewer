/**
 * 使用隔离合成数据验证 analysis sqlite search 的协议边界。
 */
import { fixture as sparseFixture } from "../fixtures/sparse-fixture.js";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证历史全文字面搜索命中原行，afterIndex不回绕。
 */
test("历史全文字面搜索命中原行，afterIndex不回绕", async (t) => {
  const f = await fixture(t, { columns: 18 }),
    revision = f.version("thread_items");
  assert.ok(revision);
  const found = await f.get(f.ref, {
    view: "history-search",
    revision,
    q: "tail target",
  });
  assert.equal(found.body.rowIndex, 1);
  assert.equal(
    (
      await f.get(f.ref, {
        view: "history-search",
        revision,
        q: "tail target",
        afterIndex: 1,
      })
    ).body.rowIndex,
    null,
  );
});
/**
 * 验证历史搜索保持原rowIndex与500行恢复位置直到终点。
 */
test("历史搜索保持原rowIndex与500行恢复位置直到终点", async (t) => {
  const f = await sparseFixture(t),
    before = await f.hashes();
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
  };
  const first = await f.get(f.ref, search);
  assert.equal(first.body.rowIndex, null);
  assert.equal(first.body.done, false);
  assert.equal(first.body.nextAfterIndex, 500);
  const found = await f.get(f.ref, {
    ...search,
    afterIndex: first.body.nextAfterIndex,
  });
  assert.equal(found.body.rowIndex, 550);
  assert.equal(found.body.filterType, "userMessage");
  assert.equal(found.body.nextAfterIndex, 550);
  const end = await f.get(f.ref, {
    ...search,
    afterIndex: found.body.nextAfterIndex,
  });
  assert.equal(end.body.rowIndex, null);
  assert.equal(end.body.done, true);
  assert.equal(end.body.nextAfterIndex, 620);
  assert.deepEqual(await f.hashes(), before);
});
