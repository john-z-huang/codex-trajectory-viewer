import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { withSQLiteSnapshot } from "../../server-dist/sqlite-snapshot.js";
import { readThreadSummaries } from "../../server-dist/sqlite-reader.js";
import {
  SNAPSHOT_NAMESPACE,
  makeSandbox,
  snapshotOptions,
  createDatabase,
  openWalWriter,
  valuesFrom,
  exists,
  assertNoSnapshotDirectories,
} from "./fixtures/sqlite-snapshot-helpers.js";

/**
 * 读取期间来源数据库身份变化触发重试。
 */
test("读取期间来源数据库身份变化触发重试", async (t) => {
  const sandbox = await makeSandbox(t);
  const sourcePath = path.join(sandbox.sqliteHome, "goals_1.sqlite");
  const oldDatabase = createDatabase(sourcePath, ["before replacement"]);
  oldDatabase.close();
  const oldPath = path.join(sandbox.sqliteHome, "previous-synthetic.sqlite");
  let attempts = 0;
  let firstIdentity;

  const result = await withSQLiteSnapshot(
    "goals_1.sqlite",
    snapshotOptions(sandbox, { maxAttempts: 3 }),
    async (copyPath, identity) => {
      attempts += 1;
      const reader = new DatabaseSync(copyPath, { readOnly: true });
      let values;
      try {
        values = valuesFrom(reader);
      } finally {
        reader.close();
      }
      if (attempts === 1) {
        firstIdentity = identity.token;
        await rename(sourcePath, oldPath);
        const replacement = createDatabase(sourcePath, ["after replacement"]);
        replacement.close();
      }
      return { values, token: identity.token };
    },
  );

  assert.equal(
    attempts,
    2,
    "an identity drift must discard and retry the first snapshot",
  );
  assert.deepEqual(result.value.values, ["after replacement"]);
  assert.notEqual(result.value.token, firstIdentity);
  assert.equal(result.identity.token, result.value.token);
  await assertNoSnapshotDirectories(sandbox);
});

/**
 * 线程摘要丢弃过期尝试结果且空会话不创建快照。
 */
test("线程摘要丢弃过期尝试结果且空会话不创建快照", async (t) => {
  const sandbox = await makeSandbox(t);
  const loggerStates = [];
  const logger = {
    /**
     * 记录本用例可观察的固定来源状态。
     */
    sourceState: (...state) => loggerStates.push(state),
  };

  const empty = await readThreadSummaries(
    sandbox.sqliteHome,
    [],
    logger,
    undefined,
    snapshotOptions(sandbox),
  );
  assert.equal(empty.size, 0);
  assert.deepEqual(loggerStates, []);
  assert.equal(
    await exists(path.join(sandbox.tempRoot, SNAPSHOT_NAMESPACE)),
    false,
    "empty sessions must skip the full database copy",
  );

  const sourcePath = path.join(sandbox.sqliteHome, "state_5.sqlite");
  const writer = new DatabaseSync(sourcePath);
  writer.exec("CREATE TABLE threads(id TEXT NOT NULL, title TEXT)");
  writer
    .prepare("INSERT INTO threads(id, title) VALUES (?, ?)")
    .run("thread-1", "stale title");
  writer.close();
  let attempts = 0;
  let deleted = false;
  const mutatingLogger = {
    /**
     * 在首次可用通知时删除合成线程行，验证过期尝试结果被丢弃。
     */
    sourceState(database, state) {
      if (database !== "state_5.sqlite" || state !== "available") return;
      attempts += 1;
      if (deleted) return;
      deleted = true;
      const sourceWriter = new DatabaseSync(sourcePath);
      try {
        sourceWriter
          .prepare("DELETE FROM threads WHERE id = ?")
          .run("thread-1");
      } finally {
        sourceWriter.close();
      }
    },
  };

  const summaries = await readThreadSummaries(
    sandbox.sqliteHome,
    [{ sessionId: "thread-1" }],
    mutatingLogger,
    undefined,
    snapshotOptions(sandbox),
  );
  assert.equal(deleted, true);
  assert.equal(
    attempts,
    2,
    "source drift after the first callback must force a retry",
  );
  assert.equal(
    summaries.has("thread-1"),
    false,
    "rows from the discarded first snapshot must not survive the retry",
  );
  await assertNoSnapshotDirectories(sandbox);
});

/**
 * 读取期间 WAL 出现或消失会重试捕获。
 */
test("读取期间 WAL 出现或消失会重试捕获", async (t) => {
  const sandbox = await makeSandbox(t);
  const sourcePath = path.join(sandbox.sqliteHome, "state_5.sqlite");
  const initial = createDatabase(sourcePath, ["main database"]);
  initial.close();
  let writer;
  sandbox.writers.push({
    /**
     * 关闭本用例的合成 SQLite writer，容忍其已被关闭。
     */
    close() {
      try {
        writer?.close();
      } catch {
        /* already closed */
      }
    },
  });

  let appearanceAttempts = 0;
  const appeared = await withSQLiteSnapshot(
    "state_5.sqlite",
    snapshotOptions(sandbox),
    async (copyPath) => {
      appearanceAttempts += 1;
      assert.equal(await exists(`${copyPath}-wal`), appearanceAttempts > 1);
      if (appearanceAttempts === 1) {
        writer = openWalWriter(sourcePath);
        writer
          .prepare("INSERT INTO sample(value) VALUES (?)")
          .run("new WAL row");
        return [];
      }
      const reader = new DatabaseSync(copyPath, { readOnly: true });
      try {
        return valuesFrom(reader);
      } finally {
        reader.close();
      }
    },
  );
  assert.equal(appearanceAttempts, 2);
  assert.deepEqual(appeared.value, ["main database", "new WAL row"]);
  writer.close();
  writer = undefined;

  const walSourcePath = path.join(
    sandbox.sqliteHome,
    "thread_history_1.sqlite",
  );
  const walDatabase = createDatabase(walSourcePath, ["wal row"]);
  walDatabase.close();
  writer = openWalWriter(walSourcePath);
  writer
    .prepare("INSERT INTO sample(value) VALUES (?)")
    .run("uncheckpointed row");
  let disappearanceAttempts = 0;
  const disappeared = await withSQLiteSnapshot(
    "thread_history_1.sqlite",
    snapshotOptions(sandbox),
    async (copyPath) => {
      disappearanceAttempts += 1;
      assert.equal(
        await exists(`${copyPath}-wal`),
        disappearanceAttempts === 1,
      );
      if (disappearanceAttempts === 1) {
        const reader = new DatabaseSync(copyPath, { readOnly: true });
        try {
          assert.deepEqual(valuesFrom(reader), [
            "wal row",
            "uncheckpointed row",
          ]);
        } finally {
          reader.close();
        }
        writer.close();
        writer = undefined;
        return [];
      }
      const reader = new DatabaseSync(copyPath, { readOnly: true });
      try {
        return valuesFrom(reader);
      } finally {
        reader.close();
      }
    },
  );
  assert.equal(disappearanceAttempts, 2);
  assert.deepEqual(disappeared.value, ["wal row", "uncheckpointed row"]);
  await assertNoSnapshotDirectories(sandbox);
});
