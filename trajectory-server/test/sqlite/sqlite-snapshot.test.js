import assert from "node:assert/strict";
import { lstat } from "node:fs/promises";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import {
  ALLOWED_SQLITE_DATABASES,
  withSQLiteSnapshot,
} from "../../server-dist/sqlite-snapshot.js";
import {
  SNAPSHOT_NAMESPACE,
  makeSandbox,
  snapshotOptions,
  createDatabase,
  openWalWriter,
  valuesFrom,
  exists,
  fileHash,
} from "./fixtures/sqlite-snapshot-helpers.js";

/**
 * 快照 helper 仅接受配置中固定的三库。
 */
test("快照 helper 仅接受配置中固定的三库", async (t) => {
  const sandbox = await makeSandbox(t);
  assert.deepEqual(ALLOWED_SQLITE_DATABASES, [
    "state_5.sqlite",
    "thread_history_1.sqlite",
    "goals_1.sqlite",
  ]);

  await assert.rejects(
    withSQLiteSnapshot(
      "unlisted.sqlite",
      snapshotOptions(sandbox),
      () => "unexpected",
    ),
    (error) => error?.code === "SQLITE_CANTOPEN",
  );
  assert.equal(
    await exists(path.join(sandbox.tempRoot, SNAPSHOT_NAMESPACE)),
    false,
    "an unlisted name must fail before creating the namespace",
  );
});

/**
 * 主库与活动 WAL 只复制到私有位置，读取副本且源字节不变。
 */
test("主库与活动 WAL 只复制到私有位置，读取副本且源字节不变", async (t) => {
  const sandbox = await makeSandbox(t);
  const sourcePath = path.join(sandbox.sqliteHome, "state_5.sqlite");
  const setup = createDatabase(sourcePath, ["first", "second"]);
  setup.close();
  const activeWriter = openWalWriter(sourcePath);
  activeWriter
    .prepare("INSERT INTO sample(value) VALUES (?)")
    .run("uncheckpointed");
  sandbox.writers.push(activeWriter);

  const sourceSidecars = [`${sourcePath}-wal`, `${sourcePath}-shm`];
  assert.equal(
    await exists(sourceSidecars[0]),
    true,
    "the fixture must have an active WAL",
  );
  assert.equal(
    await exists(sourceSidecars[1]),
    true,
    "the fixture must have an active SHM",
  );
  const originalHashes = await Promise.all(
    [sourcePath, ...sourceSidecars].map(fileHash),
  );
  let snapshotDirectory;
  const result = await withSQLiteSnapshot(
    "state_5.sqlite",
    snapshotOptions(sandbox),
    async (copyPath, identity) => {
      snapshotDirectory = path.dirname(copyPath);
      assert.equal((await lstat(snapshotDirectory)).mode & 0o777, 0o700);
      assert.equal((await lstat(copyPath)).mode & 0o777, 0o600);
      assert.equal((await lstat(`${copyPath}-wal`)).mode & 0o777, 0o600);
      assert.equal(
        await exists(`${copyPath}-shm`),
        false,
        "source SHM must not be copied into the snapshot",
      );
      assert.match(identity.token, /^[a-f0-9]{64}$/);
      assert.equal(
        identity.token.includes(sourcePath),
        false,
        "revision identity must not expose a source path",
      );

      const reader = new DatabaseSync(copyPath, { readOnly: true });
      try {
        return valuesFrom(reader);
      } finally {
        reader.close();
      }
    },
  );

  assert.deepEqual(result.value, ["first", "second", "uncheckpointed"]);
  assert.equal(result.identity.token.length, 64);
  assert.deepEqual(
    await Promise.all([sourcePath, ...sourceSidecars].map(fileHash)),
    originalHashes,
  );
  assert.equal(
    await exists(snapshotDirectory),
    false,
    "the private snapshot directory must be removed after success",
  );
  assert.equal(
    (await lstat(path.join(sandbox.tempRoot, SNAPSHOT_NAMESPACE))).mode & 0o777,
    0o700,
  );
});

/**
 * 缺失 WAL 可省略，读取失败仍清理私有副本。
 */
test("缺失 WAL 可省略，读取失败仍清理私有副本", async (t) => {
  const sandbox = await makeSandbox(t);
  const sourcePath = path.join(sandbox.sqliteHome, "thread_history_1.sqlite");
  const source = createDatabase(sourcePath, ["committed"]);
  source.close();
  assert.equal(await exists(`${sourcePath}-wal`), false);

  let snapshotDirectory;
  const value = await withSQLiteSnapshot(
    "thread_history_1.sqlite",
    snapshotOptions(sandbox),
    async (copyPath) => {
      snapshotDirectory = path.dirname(copyPath);
      assert.equal(await exists(`${copyPath}-wal`), false);
      const reader = new DatabaseSync(copyPath, { readOnly: true });
      try {
        return valuesFrom(reader);
      } finally {
        reader.close();
      }
    },
  );
  assert.deepEqual(value.value, ["committed"]);
  assert.equal(await exists(snapshotDirectory), false);

  let failedSnapshotDirectory;
  await assert.rejects(
    withSQLiteSnapshot(
      "thread_history_1.sqlite",
      snapshotOptions(sandbox),
      async (copyPath) => {
        failedSnapshotDirectory = path.dirname(copyPath);
        throw new Error("synthetic reader failure");
      },
    ),
    /synthetic reader failure/,
  );
  assert.equal(
    await exists(failedSnapshotDirectory),
    false,
    "finally cleanup must also run after reader errors",
  );
});
