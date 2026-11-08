import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lstat,
  mkdir,
  open,
  readdir,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { LOG_LOCK_FILE } from "../../server-dist/log-lock.js";
import { createFileLogger } from "../../server-dist/logger.js";
import {
  makePaths,
  recordsAt,
  exists,
  snapshot,
} from "./fixtures/logger-helpers.js";

/**
 * 来源重叠与符号链接别名在建目录前拒绝，合成源字节不变。
 */
test("来源重叠与符号链接别名在建目录前拒绝，合成源字节不变", async (t) => {
  const paths = await makePaths(t);
  const rollout = path.join(
    paths.home,
    "sessions",
    "2026",
    "10",
    "30",
    "synthetic.jsonl",
  );
  const database = path.join(paths.home, "state_5.sqlite");
  const wal = `${database}-wal`;
  const shm = `${database}-shm`;
  const separateDatabase = path.join(
    paths.sqliteHome,
    "thread_history_1.sqlite",
  );
  await mkdir(path.dirname(rollout), { recursive: true });
  await mkdir(paths.sqliteHome, { recursive: true });
  await writeFile(
    rollout,
    '{"type":"session_meta","payload":{"id":"synthetic"}}\n',
  );
  await writeFile(database, "synthetic sqlite bytes\n");
  await writeFile(wal, "synthetic wal bytes\n");
  await writeFile(shm, "synthetic shm bytes\n");
  await writeFile(separateDatabase, "synthetic separate database bytes\n");
  const fixtureFiles = [rollout, database, wal, shm, separateDatabase];
  const before = await snapshot(fixtureFiles);

  const outside = path.join(paths.base, "outside");
  await mkdir(outside);
  const aliasToHome = path.join(paths.base, "home-alias");
  const aliasOutside = path.join(paths.base, "outside-alias");
  await symlink(paths.home, aliasToHome);
  await symlink(outside, aliasOutside);

  const unsafeRoots = [
    {
      name: "日志根位于 CODEX_HOME 内时拒绝创建",
      root: path.join(paths.home, "logs"),
      target: path.join(paths.home, "logs"),
    },
    {
      name: "日志根位于 CODEX_SQLITE_HOME 内时拒绝创建",
      root: path.join(paths.sqliteHome, "logs"),
      target: path.join(paths.sqliteHome, "logs"),
    },
    {
      name: "符号链接指向 CODEX_HOME 时拒绝创建尚不存在的日志子目录",
      root: path.join(aliasToHome, "new", "logs"),
      target: path.join(paths.home, "new", "logs"),
    },
    {
      name: "祖先路径含符号链接时拒绝创建尚不存在的日志子目录",
      root: path.join(aliasOutside, "new", "logs"),
      target: path.join(outside, "new", "logs"),
    },
  ];

  for (const [index, unsafe] of unsafeRoots.entries())
    /**
     * 验证当前不安全日志根在创建目录前被拒绝，合成 Codex 来源保持不变。
     */
    await t.test(unsafe.name, async (subtest) => {
      const logger = createFileLogger({
        root: unsafe.root,
        home: paths.home,
        sqliteHome: paths.sqliteHome,
        instanceId: `${String(index + 1).repeat(32)}`,
      });
      logger.emit("server_start");
      await logger.close();
      assert.equal(logger.status().healthy, false);
      assert.equal(logger.status().lastErrorCode, "log_root_unsafe");
      assert.equal(
        await exists(unsafe.root),
        false,
        "unsafe root must not be created",
      );
      assert.equal(
        await exists(unsafe.target),
        false,
        "resolved target must not be created",
      );
      assert.deepEqual(await snapshot(fixtureFiles), before);
      subtest.diagnostic(`checked synthetic fixtures: ${fixtureFiles.length}`);
    });
});

/**
 * 拒绝既有 Codex 根后关闭 logger 不创建协调文件。
 */
test("拒绝既有 Codex 根后关闭 logger 不创建协调文件", async (t) => {
  const paths = await makePaths(t);
  for (const root of [paths.home, paths.sqliteHome]) {
    await mkdir(root, { mode: 0o700 });
    const source = path.join(root, "synthetic-source");
    await writeFile(source, "synthetic Codex source must remain unchanged\n");
    const before = await snapshot([source]);
    const entries = await readdir(root);
    const logger = createFileLogger({
      ...paths,
      root,
      /**
       * 提供本场景的诊断流替身，隔离真实 stderr 输出。
       */
      stderr: () => undefined,
    });
    logger.emit("server_start");
    await logger.close();
    assert.equal(logger.status().lastErrorCode, "log_root_unsafe");
    assert.deepEqual(await readdir(root), entries);
    assert.deepEqual(await snapshot([source]), before);
    assert.equal(await exists(path.join(root, LOG_LOCK_FILE)), false);
  }
});

/**
 * 打开与 fstat 之间锁被删除时重试且队列记录不丢失。
 */
test("打开与 fstat 之间锁被删除时重试且队列记录不丢失", async (t) => {
  const paths = await makePaths(t);
  await mkdir(paths.root, { mode: 0o700 });
  const lockPath = path.join(paths.root, LOG_LOCK_FILE);
  const control = await open(
    path.join(paths.base, "prototype-control"),
    "w",
    0o600,
  );
  const prototype = Object.getPrototypeOf(control);
  const originalStat = prototype.stat;
  await control.close();
  let released = false;
  t.mock.method(prototype, "stat", async function (...args) {
    const current = await originalStat.apply(this, args);
    const info = await lstat(lockPath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (
      !released &&
      info &&
      current.dev === info.dev &&
      current.ino === info.ino
    ) {
      released = true;
      await unlink(lockPath);
      return originalStat.apply(this, args);
    }
    return current;
  });
  const logger = createFileLogger(paths);
  logger.emit("server_start");
  await logger.close();
  assert.equal(
    released,
    true,
    "exercise the unlinked, still-open lock descriptor",
  );
  assert.equal(logger.status().healthy, true);
  assert.equal(logger.status().dropped, 0);
  assert.equal((await recordsAt(paths.root)).length, 1);
});
