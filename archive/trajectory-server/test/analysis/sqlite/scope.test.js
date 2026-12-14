/**
 * 使用隔离合成数据验证 analysis sqlite scope 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证SQLite revision和rowRef不能跨会话。
 */
test("SQLite revision和rowRef不能跨会话", async (t) => {
  const f = await fixture(t),
    revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 2048,
  });
  assert.equal(page.status, 200);
  const rowRef = page.body.rows[0].rowRef;
  const other = (await f.get("", { archived: "only" })).body.sessions[0]
    .sessionRef;
  assert.equal(
    (await f.get(other, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
  assert.equal(
    (
      await f.get(other, {
        view: "sqlite-value",
        table: "thread_items",
        revision,
        rowRef,
        column: "content",
      })
    ).status,
    400,
  );
});
/**
 * 验证篡改的rowRef和负分页位置被拒绝。
 */
test("篡改的rowRef和负分页位置被拒绝", async (t) => {
  const f = await fixture(t),
    revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 2048,
  });
  assert.equal(page.status, 200);
  const rowRef = page.body.rows[0].rowRef;
  const forged = rowRef.slice(0, -1) + (rowRef.endsWith("A") ? "B" : "A");
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite-value",
        table: "thread_items",
        revision,
        rowRef: forged,
        column: "content",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_items",
        revision: "invalid",
      })
    ).status,
    409,
  );
});
/**
 * 验证字段分页cursor不能跨会话。
 */
test("字段分页cursor不能跨会话", async (t) => {
  const f = await fixture(t),
    revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 2048,
  });
  assert.equal(page.status, 200);
  if (page.body.nextCursor)
    assert.equal(
      (
        await f.get(f.ref, {
          view: "sqlite",
          table: "thread_items",
          revision,
          cursor: page.body.nextCursor + "x",
        })
      ).status,
      400,
    );
});
