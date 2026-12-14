/**
 * 使用隔离合成数据验证 analysis sqlite versions 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createAppServer } from "../../../server-dist/index.js";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证纯追加不进入旧行边界，旧行改写使版本失效。
 */
test("纯追加不进入旧行边界，旧行改写使版本失效", async (t) => {
  const f = await fixture(t, { columns: 18 }),
    revision = f.version("thread_items");
  assert.ok(revision);
  const writer = new DatabaseSync(f.dbfile);
  writer
    .prepare(
      "INSERT INTO thread_items(thread_id,turn_id,rollout_ordinal,content) VALUES (?,?,?,?)",
    )
    .run("same-natural", "turn-1", 0, "new low ordinal");
  writer.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .body.totalRows,
    1,
  );
  const edit = new DatabaseSync(f.dbfile);
  edit.exec(
    "UPDATE thread_items SET content = content || 'changed' WHERE rowid = 1",
  );
  edit.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
});
/**
 * 验证间接turn关联冻结父行边界，关联改写使版本失效。
 */
test("间接turn关联冻结父行边界，关联改写使版本失效", async (t) => {
  const f = await fixture(t, { indirect: true }),
    revision = f.version("thread_items");
  assert.ok(revision);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(
    "INSERT INTO thread_turns VALUES ('same-natural', 'turn-new', 0); INSERT INTO thread_items(turn_id, rollout_ordinal, content) VALUES ('turn-new', 0, 'new content');",
  );
  writer.close();
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(page.body.totalRows, 1);
  const edit = new DatabaseSync(f.dbfile);
  edit.exec("UPDATE thread_turns SET turn_id = 'other' WHERE rowid = 1");
  edit.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
});
/**
 * 验证新Server实例拒绝旧实例签名。
 */
test("新Server实例拒绝旧实例签名", async (t) => {
  const f = await fixture(t),
    revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 2048,
  });
  assert.equal(page.status, 200);
  const fresh = createAppServer({ home: f.home, sqliteHome: f.sqliteHome });
  await new Promise((resolve) => fresh.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${fresh.address().port}/api/mcp/sessions/${f.ref}?` +
        new URLSearchParams({
          view: "sqlite",
          table: "thread_items",
          revision,
        }),
    );
    assert.equal(response.status, 409);
  } finally {
    await new Promise((resolve) => fresh.close(resolve));
  }
});
/**
 * 验证删除原始行使SQLite旧版本失效。
 */
test("删除原始行使SQLite旧版本失效", async (t) => {
  const f = await fixture(t),
    revision = f.version("thread_items");
  const writer = new DatabaseSync(f.dbfile);
  writer.exec("DELETE FROM thread_items WHERE rowid = 1");
  writer.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
});
/**
 * 验证schema变化使SQLite旧版本失效。
 */
test("schema变化使SQLite旧版本失效", async (t) => {
  const f = await fixture(t);
  const current = await f.get(f.ref, { view: "overview" });
  const turns = current.body.sqlite.find(
    (item) => item.table === "thread_turns",
  ).revision;
  const alter = new DatabaseSync(f.dbfile);
  alter.exec("ALTER TABLE thread_turns ADD COLUMN extra TEXT");
  alter.close();
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_turns",
        revision: turns,
      })
    ).status,
    409,
  );
});
