/**
 * 使用隔离合成数据验证 analysis sqlite value-boundaries 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "../fixtures/sparse-fixture.js";
/**
 * 验证空item_json分页后offset0全文读取正常且不误判stale。
 */
test("空item_json分页后offset0全文读取正常且不误判stale", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(
    "DELETE FROM thread_items; ALTER TABLE thread_items ADD COLUMN binary BLOB",
  );
  writer
    .prepare(
      "INSERT INTO thread_items(thread_id,rollout_ordinal,item_type,item_json,content,binary) VALUES (?,?,?,?,?,?)",
    )
    .run("filter-thread", 1, "userMessage", "", "", Buffer.alloc(0));
  writer.close();
  const before = await f.hashes();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    includeTypes: '["userMessage"]',
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(page.body.rows[0].filterType, "userMessage");
  const rowRef = page.body.rows[0].rowRef;
  const column = "item_json",
    type = "text";
  const field = page.body.rows[0].fields.find((field) => field.name === column);
  assert.equal(field.type, type);
  assert.equal(field.byteLength, 0);
  assert.equal(field.value, "");
  assert.equal(field.truncated, false);
  const value = await f.get(f.ref, {
    view: "sqlite-value",
    table: "thread_items",
    revision,
    rowRef,
    column,
    offset: 0,
  });
  assert.equal(value.status, 200, JSON.stringify(value.body));
  assert.equal(value.body.byteLength, 0);
  assert.equal(value.body.chunk, "");
  assert.equal(value.body.nextOffset, 0);
  assert.equal(value.body.done, true);
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证空content分页后offset0全文读取正常且不误判stale。
 */
test("空content分页后offset0全文读取正常且不误判stale", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(
    "DELETE FROM thread_items; ALTER TABLE thread_items ADD COLUMN binary BLOB",
  );
  writer
    .prepare(
      "INSERT INTO thread_items(thread_id,rollout_ordinal,item_type,item_json,content,binary) VALUES (?,?,?,?,?,?)",
    )
    .run("filter-thread", 1, "userMessage", "", "", Buffer.alloc(0));
  writer.close();
  const before = await f.hashes();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    includeTypes: '["userMessage"]',
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(page.body.rows[0].filterType, "userMessage");
  const rowRef = page.body.rows[0].rowRef;
  const column = "content",
    type = "text";
  const field = page.body.rows[0].fields.find((field) => field.name === column);
  assert.equal(field.type, type);
  assert.equal(field.byteLength, 0);
  assert.equal(field.value, "");
  assert.equal(field.truncated, false);
  const value = await f.get(f.ref, {
    view: "sqlite-value",
    table: "thread_items",
    revision,
    rowRef,
    column,
    offset: 0,
  });
  assert.equal(value.status, 200, JSON.stringify(value.body));
  assert.equal(value.body.byteLength, 0);
  assert.equal(value.body.chunk, "");
  assert.equal(value.body.nextOffset, 0);
  assert.equal(value.body.done, true);
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证空binary分页后offset0全文读取正常且不误判stale。
 */
test("空binary分页后offset0全文读取正常且不误判stale", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(
    "DELETE FROM thread_items; ALTER TABLE thread_items ADD COLUMN binary BLOB",
  );
  writer
    .prepare(
      "INSERT INTO thread_items(thread_id,rollout_ordinal,item_type,item_json,content,binary) VALUES (?,?,?,?,?,?)",
    )
    .run("filter-thread", 1, "userMessage", "", "", Buffer.alloc(0));
  writer.close();
  const before = await f.hashes();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    includeTypes: '["userMessage"]',
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(page.body.rows[0].filterType, "userMessage");
  const rowRef = page.body.rows[0].rowRef;
  const column = "binary",
    type = "blob";
  const field = page.body.rows[0].fields.find((field) => field.name === column);
  assert.equal(field.type, type);
  assert.equal(field.byteLength, 0);
  assert.equal(field.value, "");
  assert.equal(field.truncated, false);
  const value = await f.get(f.ref, {
    view: "sqlite-value",
    table: "thread_items",
    revision,
    rowRef,
    column,
    offset: 0,
  });
  assert.equal(value.status, 200, JSON.stringify(value.body));
  assert.equal(value.body.byteLength, 0);
  assert.equal(value.body.chunk, "");
  assert.equal(value.body.nextOffset, 0);
  assert.equal(value.body.done, true);
  assert.deepEqual(await f.hashes(), before);
});
