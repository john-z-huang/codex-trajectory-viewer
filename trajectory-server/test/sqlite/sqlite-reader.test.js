import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  readSessionSupplementSnapshot,
  searchSessionHistory,
  SupplementRevisionError,
} from "../../server-dist/sqlite-reader.js";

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
 * 验证SQLite 全历史字面搜索跨页、回绕、区分大小写并沿用只读快照关联。
 */
test("SQLite 全历史字面搜索跨页、回绕、区分大小写并沿用只读快照关联", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "codex-history-search-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "thread_history_1.sqlite");
  const writer = new DatabaseSync(file);
  t.after(() => writer.close());
  writer.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, summary TEXT); CREATE TABLE thread_items(turn_id TEXT, rollout_ordinal INTEGER, item_json TEXT);",
  );
  const needle = 'Needle %_ "quoted"';
  for (let index = 0; index < 60; index += 1) {
    writer
      .prepare(
        "INSERT INTO thread_turns VALUES ('target', ?, 'turn-only-token')",
      )
      .run(`turn-${index}`);
    writer
      .prepare("INSERT INTO thread_items VALUES (?, ?, ?)")
      .run(
        `turn-${index}`,
        index,
        index === 51 || index === 55
          ? "x".repeat(20_000) + needle
          : `plain-${index}`,
      );
  }
  writer.exec(
    "INSERT INTO thread_turns VALUES ('other', 'foreign-turn', 'foreign'); INSERT INTO thread_items VALUES ('foreign-turn', -1, 'foreign-only-token');",
  );
  const session = { sessionId: "target" };
  const { supplementRevision } = await readSessionSupplementSnapshot(
    home,
    session,
  );
  /**
   * 对本用例的固定历史版本执行搜索。
   */
  const search = (query, afterIndex = 0, revision = supplementRevision) =>
    searchSessionHistory(home, session, revision, query, afterIndex);
  assert.deepEqual(await search(needle), {
    rowIndex: 52,
    page: 2,
    totalRows: 60,
  });
  assert.deepEqual(await search(needle, 52), {
    rowIndex: 56,
    page: 2,
    totalRows: 60,
  });
  assert.deepEqual(await search(needle, 56), {
    rowIndex: 52,
    page: 2,
    totalRows: 60,
  });
  for (const query of [
    needle.toLowerCase(),
    "foreign-only-token",
    "turn-only-token",
    "absent",
  ]) {
    assert.deepEqual(await search(query), {
      rowIndex: null,
      page: null,
      totalRows: 60,
    });
  }
  await assert.rejects(search(needle, 0, "forged"), SupplementRevisionError);
  writer
    .prepare("INSERT INTO thread_items VALUES ('turn-0', -1, ?)")
    .run(needle);
  const before = await readFile(file);
  const walBefore = await readFile(`${file}-wal`);
  assert.deepEqual(
    await search(needle),
    { rowIndex: 52, page: 2, totalRows: 60 },
    "appends with low ordinals stay outside the original search range",
  );
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readFile(`${file}-wal`), walBefore);
  writer.exec(
    "UPDATE thread_items SET item_json = 'rewritten' WHERE rollout_ordinal = 51;",
  );
  await assert.rejects(search(needle), SupplementRevisionError);
});

/**
 * 验证SQLite 搜索对缺库及缺历史项目表返回可读错误。
 */
test("SQLite 搜索对缺库及缺历史项目表返回可读错误", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-history-search-missing-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const session = { sessionId: "target" };
  const missing = await readSessionSupplementSnapshot(home, session);
  await assert.rejects(
    searchSessionHistory(home, session, missing.supplementRevision, "query"),
    /database not present/,
  );
  createDatabase(
    path.join(home, "thread_history_1.sqlite"),
    "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT); INSERT INTO thread_turns VALUES ('target', 'turn');",
  );
  const partial = await readSessionSupplementSnapshot(home, session);
  await assert.rejects(
    searchSessionHistory(home, session, partial.supplementRevision, "query"),
    /table not present/,
  );
});
