/**
 * 使用隔离合成数据验证 analysis sqlite fields 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证字段游标保留全部26列与精确整数实数NULL类型。
 */
test("字段游标保留全部26列与精确整数实数NULL类型", async (t) => {
  const f = await fixture(t, { columns: 18 }),
    revision = f.version("thread_items");
  assert.ok(revision);
  const before = await f.hashes();
  let cursor,
    fields = [],
    rowRef;
  do {
    const page = await f.get(f.ref, {
      view: "sqlite",
      table: "thread_items",
      revision,
      maxBytes: 2048,
      ...(cursor ? { cursor } : {}),
    });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.ok(page.bytes <= 2048);
    assert.equal(page.body.totalRows, 1);
    fields.push(...page.body.rows.flatMap((row) => row.fields));
    rowRef ??= page.body.rows[0].rowRef;
    cursor = page.body.nextCursor;
  } while (cursor);
  assert.equal(new Set(fields.map((item) => item.name)).size, 26);
  assert.equal(
    fields.find((item) => item.name === "large_integer").value,
    "9223372036854775807",
  );
  assert.equal(
    fields.find((item) => item.name === "precise").value,
    1.2345678901234567,
  );
  assert.equal(fields.find((item) => item.name === "null_column").type, "null");
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证非历史固定来源也支持独立版本、字段分页和全文读取。
 */
test("非历史固定来源也支持独立版本、字段分页和全文读取", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  for (const table of ["threads", "thread_turns", "thread_goals"]) {
    const revision = f.version(table);
    assert.ok(revision);
    const page = await f.get(f.ref, {
      view: "sqlite",
      table,
      revision,
      maxBytes: 2048,
    });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.equal(page.body.rows.length, 1);
    for (const field of page.body.rows[0].fields) {
      const value = await f.get(f.ref, {
        view: "sqlite-value",
        table,
        revision,
        rowRef: page.body.rows[0].rowRef,
        column: field.name,
        maxBytes: 2048,
      });
      assert.equal(value.status, 200);
      assert.equal(value.body.done, true);
    }
  }
  assert.deepEqual(await f.hashes(), before);
});
