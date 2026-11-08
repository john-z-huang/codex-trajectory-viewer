import assert from "node:assert/strict";
import { lstat, mkdir, readdir, symlink, writeFile } from "node:fs/promises";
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
  valuesFrom,
  exists,
  fileHash,
  assertNoSnapshotDirectories,
} from "./fixtures/sqlite-snapshot-helpers.js";

/**
 * 活跃 rollback journal 被拒绝且不被复制。
 */
test("活跃 rollback journal 被拒绝且不被复制", async (t) => {
  const sandbox = await makeSandbox(t);
  const sourcePath = path.join(sandbox.sqliteHome, "state_5.sqlite");
  const writer = createDatabase(sourcePath);
  writer.exec("BEGIN IMMEDIATE");
  writer.prepare("INSERT INTO sample(value) VALUES (?)").run("uncommitted");
  sandbox.writers.push({
    /**
     * 回滚本用例未提交的 SQLite 事务并关闭合成 writer。
     */
    close() {
      try {
        writer.exec("ROLLBACK");
      } catch {
        /* already closed or rolled back */
      }
      try {
        writer.close();
      } catch {
        /* cleanup */
      }
    },
  });
  const journalPath = `${sourcePath}-journal`;
  assert.equal(
    await exists(journalPath),
    true,
    "the open rollback transaction must have a journal",
  );
  assert.ok(
    (await lstat(journalPath)).size > 0,
    "the rollback journal must be hot",
  );

  await assert.rejects(
    withSQLiteSnapshot(
      "state_5.sqlite",
      snapshotOptions(sandbox),
      () => "unexpected",
    ),
    (error) => error?.code === "SQLITE_BUSY",
  );
  const sourceStates = [];
  const summaries = await readThreadSummaries(
    sandbox.sqliteHome,
    [{ sessionId: "synthetic-thread" }],
    {
      /**
       * 记录本用例可观察的固定来源状态。
       */
      sourceState: (...state) => sourceStates.push(state),
    },
    undefined,
    snapshotOptions(sandbox),
  );
  assert.equal(summaries.size, 0);
  assert.deepEqual(sourceStates, [
    ["state_5.sqlite", "degraded", "sqlite_unavailable"],
  ]);
  await assertNoSnapshotDirectories(sandbox);
});

/**
 * 源 SQLite 符号链接失败安全降级为不可用。
 */
test("源 SQLite 符号链接失败安全降级为不可用", async (t) => {
  const sandbox = await makeSandbox(t);
  const outsidePath = path.join(sandbox.base, "outside-state.sqlite");
  const outside = createDatabase(outsidePath, ["must not be read"]);
  outside.close();
  const sourcePath = path.join(sandbox.sqliteHome, "state_5.sqlite");
  await symlink(outsidePath, sourcePath);
  const sourceStates = [];

  const summaries = await readThreadSummaries(
    sandbox.sqliteHome,
    [{ sessionId: "synthetic-thread" }],
    {
      /**
       * 记录本用例可观察的固定来源状态。
       */
      sourceState: (...state) => sourceStates.push(state),
    },
    undefined,
    snapshotOptions(sandbox),
  );
  assert.equal(summaries.size, 0);
  assert.deepEqual(sourceStates, [
    ["state_5.sqlite", "degraded", "sqlite_unavailable"],
  ]);
});

/**
 * 快照命名空间符号链接在触碰目标前被拒绝。
 */
test("快照命名空间符号链接在触碰目标前被拒绝", async (t) => {
  const sandbox = await makeSandbox(t);
  const namespace = path.join(sandbox.tempRoot, SNAPSHOT_NAMESPACE);
  const target = path.join(sandbox.base, "symlink-target");
  await mkdir(target);
  await symlink(target, namespace, "dir");

  await assert.rejects(
    withSQLiteSnapshot(
      "state_5.sqlite",
      snapshotOptions(sandbox),
      () => "unexpected",
    ),
    (error) => error?.code === "EACCES",
  );
  assert.equal((await lstat(namespace)).isSymbolicLink(), true);
  assert.deepEqual(await readdir(target), []);
});

/**
 * 源目录别名或日志根与命名空间重叠时建目录前拒绝。
 */
test("源目录别名或日志根与命名空间重叠时建目录前拒绝", async (t) => {
  const sandbox = await makeSandbox(t);
  const namespace = path.join(sandbox.tempRoot, SNAPSHOT_NAMESPACE);
  const alias = path.join(sandbox.base, "temp-parent-alias");
  await symlink(sandbox.tempRoot, alias, "dir");

  const protectedCases = [
    ["effective CODEX_HOME", { codexHome: path.join(namespace, "codex-home") }],
    [
      "effective CODEX_SQLITE_HOME",
      { sqliteHome: path.join(namespace, "sqlite-home") },
    ],
    ["CODEX_HOME symlink alias", { codexHome: alias }],
    ["CODEX_SQLITE_HOME symlink alias", { sqliteHome: alias }],
    ["log-root symlink alias", { defaultLogRoot: alias }],
  ];
  for (const [label, overrides] of protectedCases) {
    await assert.rejects(
      withSQLiteSnapshot(
        "state_5.sqlite",
        snapshotOptions(sandbox, overrides),
        () => "unexpected",
      ),
      (error) => error?.code === "EACCES",
      label,
    );
    assert.equal(
      await exists(namespace),
      false,
      `${label} must be rejected before namespace mkdir`,
    );
  }

  /**
   * 恢复本用例临时替换的环境变量。
   */
  const restoreEnvironment = (name, prior) => {
    if (prior === undefined) delete process.env[name];
    else process.env[name] = prior;
  };
  for (const name of ["CODEX_HOME", "CODEX_SQLITE_HOME"]) {
    const prior = process.env[name];
    process.env[name] = alias;
    try {
      await assert.rejects(
        withSQLiteSnapshot(
          "state_5.sqlite",
          snapshotOptions(sandbox),
          () => "unexpected",
        ),
        (error) => error?.code === "EACCES",
        `${name} environment alias`,
      );
      assert.equal(
        await exists(namespace),
        false,
        `${name} must be rejected before namespace mkdir`,
      );
    } finally {
      restoreEnvironment(name, prior);
    }
  }
});

/**
 * 临时父目录下普通受保护兄弟目录不被误判重叠。
 */
test("临时父目录下普通受保护兄弟目录不被误判重叠", async (t) => {
  const sandbox = await makeSandbox(t);
  const sourcePath = path.join(sandbox.sqliteHome, "goals_1.sqlite");
  const writer = createDatabase(sourcePath, ["sibling paths are allowed"]);
  writer.close();
  const sibling = path.join(sandbox.base, "unrelated-sibling.txt");
  await writeFile(sibling, "preserve this sibling", { mode: 0o600 });
  const before = await fileHash(sibling);

  const result = await withSQLiteSnapshot(
    "goals_1.sqlite",
    snapshotOptions(sandbox),
    async (copyPath) => {
      const reader = new DatabaseSync(copyPath, { readOnly: true });
      try {
        return valuesFrom(reader);
      } finally {
        reader.close();
      }
    },
  );
  assert.deepEqual(result.value, ["sibling paths are allowed"]);
  assert.equal(await fileHash(sibling), before);
  await assertNoSnapshotDirectories(sandbox);
});
