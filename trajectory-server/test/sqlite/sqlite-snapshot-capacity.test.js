import assert from "node:assert/strict";
import { readdir, utimes } from "node:fs/promises";
import { test } from "node:test";
import path from "node:path";
import { withSQLiteSnapshot } from "../../server-dist/sqlite-snapshot.js";
import {
  SNAPSHOT_NAMESPACE,
  makeSandbox,
  snapshotOptions,
  createDatabase,
  assertNoSnapshotDirectories,
} from "./fixtures/sqlite-snapshot-helpers.js";

/**
 * 持续变化的来源在有限重试后失败。
 */
test("持续变化的来源在有限重试后失败", async (t) => {
  const sandbox = await makeSandbox(t);
  const sourcePath = path.join(sandbox.sqliteHome, "goals_1.sqlite");
  const source = createDatabase(sourcePath);
  source.close();
  let attempts = 0;
  const initialSeconds = Date.now() / 1000;

  await assert.rejects(
    withSQLiteSnapshot(
      "goals_1.sqlite",
      snapshotOptions(sandbox, { maxAttempts: 2 }),
      async () => {
        attempts += 1;
        const changedTime = new Date((initialSeconds + attempts * 2) * 1000);
        await utimes(sourcePath, changedTime, changedTime);
        return null;
      },
    ),
    (error) => error?.code === "SQLITE_BUSY",
  );
  assert.equal(
    attempts,
    2,
    "the helper must stop at its configured retry limit",
  );
  await assertNoSnapshotDirectories(sandbox);
});

/**
 * 快照并发与等待队列有上限，拒绝溢出并清理所有接受的副本。
 */
test("快照并发与等待队列有上限，拒绝溢出并清理所有接受的副本", async (t) => {
  const sandbox = await makeSandbox(t);
  const source = createDatabase(
    path.join(sandbox.sqliteHome, "state_5.sqlite"),
  );
  source.close();
  const namespace = path.join(sandbox.tempRoot, SNAPSHOT_NAMESPACE);
  let activeReaders = 0;
  let maximumActiveReaders = 0;
  let maximumSnapshotDirectories = 0;
  let enteredFirstPair;
  const firstPairEntered = new Promise((resolve) => {
    enteredFirstPair = resolve;
  });
  let releaseReaders;
  const readerGate = new Promise((resolve) => {
    releaseReaders = resolve;
  });

  /**
   * 占用一次合成读取名额并等待门闩，以观察并发和快照目录上限。
   */
  const read = async () => {
    activeReaders += 1;
    maximumActiveReaders = Math.max(maximumActiveReaders, activeReaders);
    const directories = await readdir(namespace);
    maximumSnapshotDirectories = Math.max(
      maximumSnapshotDirectories,
      directories.filter((entry) => entry.startsWith("snapshot-")).length,
    );
    if (activeReaders === 2) enteredFirstPair();
    await readerGate;
    activeReaders -= 1;
    return "read";
  };
  const jobs = Array.from({ length: 10 }, () =>
    withSQLiteSnapshot("state_5.sqlite", snapshotOptions(sandbox), read),
  );
  const overflow = withSQLiteSnapshot(
    "state_5.sqlite",
    snapshotOptions(sandbox),
    read,
  ).then(
    () => null,
    (error) => error,
  );

  await firstPairEntered;
  assert.equal(maximumActiveReaders, 2);
  assert.equal(
    (await overflow)?.code,
    "SQLITE_BUSY",
    "the ninth waiter must be rejected without a copy",
  );
  releaseReaders();
  const accepted = await Promise.all(jobs.slice(0, 10));

  assert.deepEqual(
    accepted.map((result) => result.value),
    Array(10).fill("read"),
  );
  assert.equal(maximumActiveReaders, 2);
  assert.ok(
    maximumSnapshotDirectories <= 2,
    "no more than two private copies may exist at once",
  );
  await assertNoSnapshotDirectories(sandbox);
});
