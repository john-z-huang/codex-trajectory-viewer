import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  readSessionSupplement,
  readSessionSupplementSnapshot,
  SupplementRevisionError,
} from "../../server-dist/sqlite-reader.js";

/**
 * 验证会话说明全量读取所有关联行与长字段，历史仍按页读取且不修改合成数据库。
 */
test("会话说明全量读取所有关联行与长字段，历史仍按页读取且不修改合成数据库", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-full-description-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const description = `${"完整说明".repeat(4_000)}说明末尾`;
  const files = [
    "state_5.sqlite",
    "goals_1.sqlite",
    "thread_history_1.sqlite",
  ].map((name) => path.join(home, name));
  for (const [index, file] of files.entries()) {
    const db = new DatabaseSync(file);
    try {
      const table = ["threads", "thread_goals", "thread_items"][index];
      db.exec(
        `CREATE TABLE ${table}(thread_id TEXT, extra_field TEXT, binary_value BLOB)`,
      );
      const insert = db.prepare(`INSERT INTO ${table} VALUES (?, ?, ?)`);
      db.exec("BEGIN");
      for (let row = 0; row < 505; row += 1)
        insert.run(
          "target",
          row === 504 ? description : `row-${row}`,
          new Uint8Array([0, 255]),
        );
      insert.run("other", "不能读取其他会话说明", new Uint8Array());
      db.exec("COMMIT");
    } finally {
      db.close();
    }
  }
  const before = await Promise.all(
    files.map(async (file) =>
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
    ),
  );
  const session = { id: "target", sessionId: "target" };
  const legacy = await readSessionSupplement(home, session, { historyPage: 2 });
  const snapshot = await readSessionSupplementSnapshot(home, session, {
    historyPage: 2,
  });
  for (const sources of [legacy, snapshot.supplement]) {
    for (const source of sources.filter(
      (source) => source.database !== "thread_history_1.sqlite",
    )) {
      const table = source.tables[0];
      assert.equal(table.rows.length, 505);
      assert.equal(table.rows.at(-1).extra_field, description);
      assert.deepEqual(table.rows.at(-1).binary_value, [0, 255]);
      assert.equal(table.pagination, undefined);
      assert.ok(table.rows.every((row) => row.thread_id === "target"));
    }
    const items = sources
      .find((source) => source.database === "thread_history_1.sqlite")
      .tables.find((table) => table.table === "thread_items");
    assert.equal(items.rows.length, 50);
    assert.equal(items.rows[0].extra_field, "row-50");
    assert.equal(items.pagination.totalRows, 505);
    assert.equal(items.pagination.page, 2);
  }
  for (const sources of [
    await readSessionSupplement(home, session, { historyPage: 11 }),
    (await readSessionSupplementSnapshot(home, session, { historyPage: 11 }))
      .supplement,
  ]) {
    const items = sources
      .find((source) => source.database === "thread_history_1.sqlite")
      .tables.find((table) => table.table === "thread_items");
    assert.equal(
      items.rows.at(-1).extra_field,
      description,
      "history fields also retain text beyond 12000 characters",
    );
    assert.deepEqual(items.rows.at(-1).binary_value, [0, 255]);
  }
  assert.deepEqual(
    await Promise.all(
      files.map(async (file) =>
        createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
      ),
    ),
    before,
  );
});

/**
 * 验证SQLite 快照按原始行边界分页，关联 items 不依赖当前 turns 页且不读入低 ordinal 新行。
 */
test("SQLite 快照按原始行边界分页，关联 items 不依赖当前 turns 页且不读入低 ordinal 新行", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-snapshot-relations-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "thread_history_1.sqlite");
  const writer = new DatabaseSync(file);
  t.after(() => writer.close());
  writer.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER); CREATE TABLE thread_items(turn_id TEXT, rollout_ordinal INTEGER, content TEXT);",
  );
  for (let i = 0; i < 53; i++) {
    writer
      .prepare("INSERT INTO thread_turns VALUES ('target', ?, ?)")
      .run(`turn-${i}`, i);
    writer
      .prepare("INSERT INTO thread_items VALUES (?, ?, ?)")
      .run(`turn-${i}`, i, `old-${i}`);
  }
  const initial = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  writer.exec(
    "INSERT INTO thread_turns VALUES ('target', 'new-turn', -1), ('other', 'other-turn', 1); INSERT INTO thread_items VALUES ('turn-0', -1, 'new-low-ordinal'), ('new-turn', -2, 'new-turn-item'), ('other-turn', 0, 'unrelated');",
  );
  const before = await readFile(file);
  const walBefore = await readFile(`${file}-wal`);
  const old = await readSessionSupplementSnapshot(
    home,
    { sessionId: "target" },
    { historyPage: 2, revision: initial.supplementRevision },
  );
  assert.equal(old.supplementRevision, initial.supplementRevision);
  const tables = old.supplement[0].tables;
  for (const table of tables)
    assert.deepEqual(table.pagination, {
      page: 2,
      pageSize: 50,
      totalRows: 53,
      hasMore: false,
    });
  assert.deepEqual(
    tables
      .find((table) => table.table === "thread_items")
      .rows.map((row) => row.content),
    ["old-50", "old-51", "old-52"],
  );
  const fresh = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  assert.equal(
    fresh.supplement[1].tables.find((table) => table.table === "thread_items")
      .pagination.totalRows,
    55,
  );
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readFile(`${file}-wal`), walBefore);
});

/**
 * 验证SQLite 快照校验完整历史值、删除和 schema，拒绝伪造或跨会话版本。
 */
test("SQLite 快照校验完整历史值、删除和 schema，拒绝伪造或跨会话版本", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-snapshot-validation-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "thread_history_1.sqlite");
  const writer = new DatabaseSync(file);
  t.after(() => writer.close());
  writer.exec(
    "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT); CREATE TABLE thread_items(thread_id TEXT, content TEXT); INSERT INTO thread_turns VALUES ('target', 'turn');",
  );
  writer
    .prepare("INSERT INTO thread_items VALUES ('target', ?)")
    .run("x".repeat(13_000) + "a");
  /**
   * 捕获本场景的补充版本以验证后续变化。
   */
  const capture = () =>
    readSessionSupplementSnapshot(home, { sessionId: "target" });
  /**
   * 读取当前合成来源以执行局部断言。
   */
  const read = (revision, sessionId = "target") =>
    readSessionSupplementSnapshot(
      home,
      { sessionId },
      { historyPage: 2, revision },
    );
  const initial = await capture();
  await assert.rejects(
    read(initial.supplementRevision + "x"),
    SupplementRevisionError,
  );
  await assert.rejects(read("x".repeat(8_193)), SupplementRevisionError);
  await assert.rejects(
    read(initial.supplementRevision, "other"),
    SupplementRevisionError,
  );
  writer
    .prepare("UPDATE thread_items SET content = ?")
    .run("x".repeat(13_000) + "b");
  await assert.rejects(
    read(initial.supplementRevision),
    SupplementRevisionError,
    "hash the complete value beyond the display truncation",
  );
  const beforeDelete = await capture();
  writer.exec("DELETE FROM thread_items;");
  await assert.rejects(
    read(beforeDelete.supplementRevision),
    SupplementRevisionError,
  );
  const beforeSchema = await capture();
  writer.exec("ALTER TABLE thread_turns ADD COLUMN extra TEXT;");
  await assert.rejects(
    read(beforeSchema.supplementRevision),
    SupplementRevisionError,
  );
});
