/**
 * 使用隔离合成数据验证 analysis sqlite values 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证UTF8文本按源字节偏移完整分块重构。
 */
test("UTF8文本按源字节偏移完整分块重构", async (t) => {
  const f = await fixture(t);
  const revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 65536,
  });
  const rowRef = page.body.rows[0].rowRef;
  const column = "content",
    expected = Buffer.from(f.content);
  let offset = 0,
    chunks = [];
  while (true) {
    const value = await f.get(f.ref, {
      view: "sqlite-value",
      table: "thread_items",
      revision,
      rowRef,
      column,
      offset,
      maxBytes: 2048,
    });
    assert.equal(value.status, 200, JSON.stringify(value.body));
    assert.ok(value.bytes <= 2048);
    chunks.push(
      Buffer.from(
        value.body.chunk,
        value.body.encoding === "base64" ? "base64" : "utf8",
      ),
    );
    if (value.body.done) break;
    assert.ok(value.body.nextOffset > offset);
    offset = value.body.nextOffset;
  }
  assert.deepEqual(Buffer.concat(chunks), expected);
});
/**
 * 验证BLOB按源字节偏移完整分块重构。
 */
test("BLOB按源字节偏移完整分块重构", async (t) => {
  const f = await fixture(t);
  const revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 65536,
  });
  const rowRef = page.body.rows[0].rowRef;
  const column = "binary",
    expected = f.blob;
  let offset = 0,
    chunks = [];
  while (true) {
    const value = await f.get(f.ref, {
      view: "sqlite-value",
      table: "thread_items",
      revision,
      rowRef,
      column,
      offset,
      maxBytes: 2048,
    });
    assert.equal(value.status, 200, JSON.stringify(value.body));
    assert.ok(value.bytes <= 2048);
    chunks.push(
      Buffer.from(
        value.body.chunk,
        value.body.encoding === "base64" ? "base64" : "utf8",
      ),
    );
    if (value.body.done) break;
    assert.ok(value.body.nextOffset > offset);
    offset = value.body.nextOffset;
  }
  assert.deepEqual(Buffer.concat(chunks), expected);
});
/**
 * 验证未知列和跨表版本均被拒绝。
 */
test("未知列和跨表版本均被拒绝", async (t) => {
  const f = await fixture(t);
  const revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 65536,
  });
  const rowRef = page.body.rows[0].rowRef;
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite-value",
        table: "thread_items",
        revision,
        rowRef,
        column: 'content"; DROP TABLE threads;--',
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "threads", revision })).status,
    409,
  );
});
