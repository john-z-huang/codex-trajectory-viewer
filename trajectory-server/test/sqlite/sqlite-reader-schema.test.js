import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readSessionSupplement } from "../../server-dist/sqlite-reader.js";

/**
 * 创建本用例的隔离 SQLite fixture。
 */
function createDatabase(file, sql) {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

/**
 * 验证SQLite 缺失、损坏、schema 漂移与越界符号链接均作为来源状态返回。
 */
test("SQLite 缺失、损坏、schema 漂移与越界符号链接均作为来源状态返回", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "codex-sqlite-errors-"));
  const outside = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-outside-"),
  );
  t.after(async () => {
    await rm(home, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });
  await writeFile(path.join(home, "thread_history_1.sqlite"), "not sqlite");
  createDatabase(
    path.join(home, "goals_1.sqlite"),
    "CREATE TABLE unrelated(value TEXT);",
  );
  createDatabase(
    path.join(outside, "state_5.sqlite"),
    "CREATE TABLE threads(id TEXT); INSERT INTO threads VALUES ('secret');",
  );
  await symlink(
    path.join(outside, "state_5.sqlite"),
    path.join(home, "state_5.sqlite"),
  );
  const sources = await readSessionSupplement(home, { sessionId: "secret" });
  assert.equal(sources[0].available, false);
  assert.match(sources[0].error, /escapes CODEX_SQLITE_HOME/);
  assert.equal(sources[1].available, false);
  assert.equal(sources[2].available, true);
  assert.equal(sources[2].tables.length, 1);
  assert.equal(sources[2].tables[0].reason, "table not present in this schema");
});

/**
 * 验证thread history 使用标准 thread_id / turn_id，缺少可选列仍可关联 items。
 */
test("线程历史使用标准 thread_id / turn_id，缺少可选列仍可关联 items", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-standard-columns-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const threadId = "standard-thread";
  createDatabase(
    path.join(home, "thread_history_1.sqlite"),
    `
    CREATE TABLE thread_turns(thread_id TEXT NOT NULL, turn_id TEXT NOT NULL);
    CREATE TABLE thread_items(thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, item_type TEXT NOT NULL);
    INSERT INTO thread_turns VALUES ('${threadId}', 'turn-standard');
    INSERT INTO thread_items VALUES ('${threadId}', 'turn-standard', 'assistant_message');
  `,
  );
  const sources = await readSessionSupplement(home, { sessionId: threadId });
  const history = sources.find(
    (source) => source.database === "thread_history_1.sqlite",
  );
  assert.deepEqual(
    history.tables.find((table) => table.table === "thread_turns").rows,
    [{ thread_id: threadId, turn_id: "turn-standard" }],
  );
  assert.deepEqual(
    history.tables.find((table) => table.table === "thread_items").rows,
    [
      {
        thread_id: threadId,
        turn_id: "turn-standard",
        item_type: "assistant_message",
      },
    ],
  );
});

/**
 * 验证thread history 按 50 条分页读取且不改动 SQLite 文件。
 */
test("线程历史按 50 条分页读取且不改动 SQLite 文件", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-history-pages-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const threadId = "paged-thread";
  const values = Array.from(
    { length: 53 },
    (_, index) => `('${threadId}', 'turn-${index}', ${index})`,
  ).join(",");
  const dbPath = path.join(home, "thread_history_1.sqlite");
  createDatabase(
    dbPath,
    `
    CREATE TABLE thread_turns(thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, rollout_ordinal INTEGER NOT NULL);
    CREATE TABLE thread_items(thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, rollout_ordinal INTEGER NOT NULL);
    INSERT INTO thread_turns VALUES ${values};
    INSERT INTO thread_items VALUES ${values};
  `,
  );
  const before = createHash("sha256")
    .update(await readFile(dbPath))
    .digest("hex");
  /**
   * 读取本用例的指定历史页。
   */
  const readPage = async (historyPage) => {
    const sources = await readSessionSupplement(
      home,
      { sessionId: threadId },
      { historyPage },
    );
    return sources.find(
      (source) => source.database === "thread_history_1.sqlite",
    ).tables;
  };
  const firstPage = await readPage(1);
  const secondPage = await readPage(2);
  for (const tableName of ["thread_turns", "thread_items"]) {
    const first = firstPage.find((table) => table.table === tableName);
    const second = secondPage.find((table) => table.table === tableName);
    assert.equal(first.rows.length, 50);
    assert.deepEqual(first.pagination, {
      page: 1,
      pageSize: 50,
      totalRows: 53,
      hasMore: true,
    });
    assert.equal(second.rows.length, 3);
    assert.deepEqual(second.pagination, {
      page: 2,
      pageSize: 50,
      totalRows: 53,
      hasMore: false,
    });
    assert.deepEqual(
      second.rows.map((row) => row.rollout_ordinal),
      [50, 51, 52],
    );
  }
  assert.equal(
    createHash("sha256")
      .update(await readFile(dbPath))
      .digest("hex"),
    before,
  );
});
