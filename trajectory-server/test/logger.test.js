/**
 * 使用隔离合成数据验证安全日志字段、队列、轮转与清理。
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LOG_LOCK_FILE } from "../server-dist/log-lock.js";
import {
  createAppLogger,
  createFileLogger,
  DEFAULT_LOG_LIMITS,
} from "../server-dist/logger.js";

const FIXED_INSTANCE_IDS = "abcdef0123456789abcdef0123456789";
const validUuid = "123e4567-e89b-42d3-a456-426614174000";

/**
 * 准备日志用例的隔离源目录和输出目录。
 */
async function makePaths(t) {
  const tempRoot = await realpath(os.tmpdir());
  const base = await mkdtemp(path.join(tempRoot, "ctv-logger-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  return {
    base,
    root: path.join(base, "log-root"),
    home: path.join(base, "codex-home"),
    sqliteHome: path.join(base, "sqlite-home"),
  };
}

/**
 * 按宿主本地日期构造预期分段目录。
 */
function hostDate(date) {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * 日志根遵循显式选项、环境变量、默认值优先级且不接触真实 home。
 */
test("日志根遵循显式选项、环境变量、默认值优先级且不接触真实 home", async (t) => {
  const paths = await makePaths(t);
  const fakeHome = path.join(paths.base, "synthetic-user-home");
  const configuredRoot = path.join(paths.base, "configured-log-root");
  const fakeCwd = path.join(paths.base, "synthetic-working-directory");
  const previous = process.env.CTV_LOG_ROOT;
  t.mock.method(os, "homedir", () => fakeHome);
  t.mock.method(process, "cwd", () => fakeCwd);
  const options = {
    home: paths.home,
    sqliteHome: paths.sqliteHome,
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => new Date(2026, 10, 6, 12),
  };
  /**
   * 用指定配置创建并关闭合成 logger，核对目录选择未产生错误。
   */
  const write = async (overrides) => {
    const logger = createFileLogger({ ...options, ...overrides });
    logger.emit("server_start");
    await logger.close();
    assert.equal(logger.status().lastErrorCode, null);
  };
  try {
    delete process.env.CTV_LOG_ROOT;
    await write({});
    const defaultRoot = path.join(
      fakeHome,
      ".local/state/codex-trajectory-viewer/logs",
    );
    assert.ok(
      (await recordsAt(defaultRoot)).some(
        (record) => record.event === "server_start",
      ),
    );
    for (const value of ["", "   "]) {
      process.env.CTV_LOG_ROOT = value;
      await write({});
    }
    assert.equal((await recordsAt(fakeCwd)).length, 0);
    process.env.CTV_LOG_ROOT = configuredRoot;
    await write({});
    assert.ok(
      (await recordsAt(configuredRoot)).some(
        (record) => record.event === "server_start",
      ),
    );
    await write({ root: paths.root });
    assert.ok(
      (await recordsAt(paths.root)).some(
        (record) => record.event === "server_start",
      ),
    );
    await mkdir(paths.home, { recursive: true });
    const protectedSource = path.join(paths.home, "synthetic-source.jsonl");
    await writeFile(
      protectedSource,
      "synthetic Codex source must stay unchanged\n",
    );
    const before = await readFile(protectedSource);
    const unsafeRoot = path.join(paths.home, "nested-log-root");
    process.env.CTV_LOG_ROOT = unsafeRoot;
    const rejected = createFileLogger(options);
    rejected.emit("server_start");
    await rejected.close();
    assert.equal(rejected.status().lastErrorCode, "log_root_unsafe");
    assert.deepEqual(await readFile(protectedSource), before);
    await assert.rejects(lstat(unsafeRoot), { code: "ENOENT" });
  } finally {
    if (previous === undefined) delete process.env.CTV_LOG_ROOT;
    else process.env.CTV_LOG_ROOT = previous;
  }
});

/**
 * 读取合成日志根中的日期分组。
 */
async function dateDirectories(root) {
  const entries = await readdir(root, { withFileTypes: true }).catch(
    (error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  return entries
    .filter(
      (entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name),
    )
    .map((entry) => ({ name: entry.name, path: path.join(root, entry.name) }));
}

/**
 * 列出本次测试生成的日志分段。
 */
async function logFiles(root) {
  const result = [];
  for (const day of await dateDirectories(root)) {
    for (const entry of await readdir(day.path, { withFileTypes: true })) {
      if (
        /^(server|http|browser)-[a-f0-9]{32}-\d+\.jsonl$/.test(entry.name) &&
        entry.isFile()
      ) {
        result.push(path.join(day.path, entry.name));
      }
    }
  }
  return result.sort();
}

/**
 * 解析指定合成日志位置的事件记录。
 */
async function recordsAt(root) {
  const records = [];
  for (const file of await logFiles(root)) {
    const text = await readFile(file, "utf8");
    for (const line of text.split("\n"))
      if (line) records.push(JSON.parse(line));
  }
  return records;
}

/**
 * 统计临时目录普通文件的字节数。
 */
async function regularFileBytes(root) {
  let total = 0;
  /**
   * 收集本次合成目录遍历结果。
   */
  const visit = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(
      (error) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    )) {
      const item = path.join(directory, entry.name);
      const info = await lstat(item);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) await visit(item);
      else if (info.isFile() && info.nlink === 1) total += info.size;
    }
  };
  await visit(root);
  return total;
}

/**
 * 定位属于指定测试实例的日志分段。
 */
async function findLogForInstance(root, instanceId) {
  return (await logFiles(root)).find((file) =>
    path.basename(file).includes(`-${instanceId}-`),
  );
}

/**
 * 检查本用例临时路径是否存在。
 */
async function exists(file) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * 构造保留安全记录和关闭次数的内存接收器。
 */
function memorySink(onWrite = async () => undefined) {
  const records = [];
  let closeCount = 0;
  return {
    records,
    sink: {
      /**
       * 接收本场景的写入记录以验证队列或失败行为。
       */
      async write(record, serialized) {
        await onWrite(record, serialized);
        records.push(JSON.parse(serialized));
      },
      /**
       * 执行测试接收器的关闭动作以验证资源回收。
       */
      async close() {
        closeCount += 1;
      },
      /**
       * 读取测试替身的资源关闭次数。
       */
      get closeCount() {
        return closeCount;
      },
    },
  };
}

/**
 * 提供由用例显式完成的异步步骤。
 */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * 等待可观察条件满足，超时使本用例失败。
 */
async function waitFor(predicate, message) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * 等待异步可观察条件，避免固定长睡眠。
 */
async function waitForAsync(predicate, message) {
  const deadline = Date.now() + 1000;
  while (!(await predicate())) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * 记录合成文件状态以检查未知文件未被改写。
 */
async function snapshot(files) {
  const pairs = await Promise.all(
    files.map(async (file) => [
      file,
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
    ]),
  );
  return Object.fromEntries(pairs);
}

/**
 * 默认容量、保留天数和总量限制保持不变。
 */
test("默认容量、保留天数和总量限制保持不变", () => {
  assert.deepEqual(DEFAULT_LOG_LIMITS, {
    maxFileBytes: 10 * 1024 * 1024,
    retentionDays: 14,
    maxTotalBytes: 512 * 1024 * 1024,
    maxQueueEvents: 1000,
    maxQueueBytes: 1024 * 1024,
    closeTimeoutMs: 1500,
  });
});

/**
 * 日志按宿主本地日期分组且按容量轮转。
 */
test("日志按宿主本地日期分组且按容量轮转", async (t) => {
  const paths = await makePaths(t);
  const jan2 = new Date(2007, 0, 2, 23, 59, 59);
  const jan3 = new Date(2007, 0, 3, 0, 0, 1);
  const times = [jan2, jan2, jan3, jan3];
  let index = 0;
  const logger = createFileLogger({
    ...paths,
    instanceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => times[Math.min(index++, times.length - 1)],
    limits: { maxFileBytes: 512 },
  });
  t.after(() => logger.close());
  for (let event = 0; event < 20; event += 1) logger.emit("server_start");
  await logger.close();

  const files = await logFiles(paths.root);
  assert.ok(
    files.length > 2,
    "multiple segments should be created across the two days and size limit",
  );
  assert.deepEqual(
    (await dateDirectories(paths.root)).map((entry) => entry.name).sort(),
    ["2007-01-02", "2007-01-03"],
  );
  assert.equal((await recordsAt(paths.root)).length, 20);
  for (const file of files)
    assert.ok(
      (await stat(file)).size <= 512,
      `${path.basename(file)} exceeded its injected limit`,
    );

  const offsetDate = new Date("2026-10-30T23:30:00-11:00");
  const offsetLogger = createFileLogger({
    ...paths,
    instanceId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => offsetDate,
  });
  t.after(() => offsetLogger.close());
  offsetLogger.emit("server_start");
  await offsetLogger.close();
  assert.ok(
    (await dateDirectories(paths.root)).some(
      (entry) => entry.name === hostDate(offsetDate),
    ),
    "offset timestamps use the machine's local calendar date",
  );
});

/**
 * 保留策略只清理自有关闭分段，保留未知、链接和活动文件。
 */
test("保留策略只清理自有关闭分段，保留未知、链接和活动文件", async (t) => {
  const paths = await makePaths(t);
  const oldDate = new Date(2026, 4, 17, 12);
  const cutoffDate = new Date(2026, 4, 19, 12);
  const today = new Date(2026, 4, 20, 12);
  const retention = { retentionDays: 2 };

  const oldLogger = createFileLogger({
    ...paths,
    instanceId: "11111111111111111111111111111111",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => oldDate,
    limits: retention,
  });
  oldLogger.emit("server_start");
  await oldLogger.close();
  const oldOwnedFile = await findLogForInstance(
    paths.root,
    "11111111111111111111111111111111",
  );
  assert.ok(oldOwnedFile);

  const boundaryLogger = createFileLogger({
    ...paths,
    instanceId: "22222222222222222222222222222222",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => cutoffDate,
    limits: retention,
  });
  boundaryLogger.emit("server_start");
  await boundaryLogger.close();
  const boundaryFile = await findLogForInstance(
    paths.root,
    "22222222222222222222222222222222",
  );
  assert.ok(boundaryFile);

  const activeLogger = createFileLogger({
    ...paths,
    instanceId: "33333333333333333333333333333333",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => oldDate,
    limits: retention,
  });
  t.after(() => activeLogger.close());
  activeLogger.emit("server_start");
  await waitForAsync(
    () => findLogForInstance(paths.root, "33333333333333333333333333333333"),
    "active segment was not created",
  );
  const activeFile = await findLogForInstance(
    paths.root,
    "33333333333333333333333333333333",
  );
  assert.ok(activeFile);

  const oldDirectory = path.dirname(oldOwnedFile);
  const unknownFile = path.join(oldDirectory, `http-${"d".repeat(32)}-9.jsonl`);
  const hardlinkFile = path.join(
    oldDirectory,
    `server-${"e".repeat(32)}-9.jsonl`,
  );
  const symlinkFile = path.join(
    oldDirectory,
    `browser-${"f".repeat(32)}-9.jsonl`,
  );
  const hardlinkTarget = path.join(paths.base, "outside-hardlink-target.txt");
  const symlinkTarget = path.join(paths.base, "outside-symlink-target.txt");
  await writeFile(unknownFile, "unknown but must remain\n");
  await writeFile(hardlinkTarget, "hardlink target must remain\n");
  await link(hardlinkTarget, hardlinkFile);
  await writeFile(symlinkTarget, "symlink target must remain\n");
  await symlink(symlinkTarget, symlinkFile);

  const currentLogger = createFileLogger({
    ...paths,
    instanceId: "44444444444444444444444444444444",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => today,
    limits: retention,
  });
  t.after(() => currentLogger.close());
  currentLogger.emit("server_start");
  await currentLogger.close();

  assert.equal(
    await exists(oldOwnedFile),
    false,
    "old, owned, closed log segment should be removed",
  );
  assert.equal(
    await exists(
      path.join(
        path.dirname(oldOwnedFile),
        `.owner-${path.basename(oldOwnedFile)}`,
      ),
    ),
    false,
  );
  assert.equal(
    await exists(activeFile),
    true,
    "an active segment from another logger must remain",
  );
  assert.equal(
    await exists(
      path.join(
        path.dirname(activeFile),
        `.active-${path.basename(activeFile)}`,
      ),
    ),
    true,
  );
  assert.equal(
    await exists(boundaryFile),
    true,
    "the first retained calendar day must remain",
  );
  assert.equal(
    await exists(unknownFile),
    true,
    "a matching filename without owner metadata must remain",
  );
  assert.equal(
    (await lstat(hardlinkFile)).nlink,
    2,
    "a hard-linked log must not be removed",
  );
  assert.equal(
    (await lstat(symlinkFile)).isSymbolicLink(),
    true,
    "a symlinked log must not be followed or removed",
  );
  assert.equal(
    await readFile(symlinkTarget, "utf8"),
    "symlink target must remain\n",
  );
  assert.equal(
    await readFile(hardlinkTarget, "utf8"),
    "hardlink target must remain\n",
  );
});

/**
 * 总量预算优先回收最早关闭分段且不触碰活动分段。
 */
test("总量预算优先回收最早关闭分段且不触碰活动分段", async (t) => {
  const paths = await makePaths(t);
  const day = new Date(2026, 6, 15, 12);
  const oldLogger = createFileLogger({
    ...paths,
    instanceId: "55555555555555555555555555555555",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => day,
  });
  for (let i = 0; i < 20; i += 1) oldLogger.emit("server_start");
  await oldLogger.close();
  const oldFile = await findLogForInstance(
    paths.root,
    "55555555555555555555555555555555",
  );
  assert.ok(oldFile);

  const activeLogger = createFileLogger({
    ...paths,
    instanceId: "66666666666666666666666666666666",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => day,
  });
  t.after(() => activeLogger.close());
  activeLogger.emit("server_start");
  await waitForAsync(
    () => findLogForInstance(paths.root, "66666666666666666666666666666666"),
    "active budget fixture was not created",
  );
  const activeFile = await findLogForInstance(
    paths.root,
    "66666666666666666666666666666666",
  );
  assert.ok(activeFile);

  const budget = 2048;
  assert.ok(
    (await regularFileBytes(paths.root)) > budget,
    "fixture should exceed the injected shared root budget",
  );
  const boundedLogger = createFileLogger({
    ...paths,
    instanceId: "77777777777777777777777777777777",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => day,
    limits: { maxTotalBytes: budget },
  });
  t.after(() => boundedLogger.close());
  boundedLogger.emit("server_shutdown");
  await boundedLogger.close();

  assert.equal(
    await exists(oldFile),
    false,
    "oldest closed segment should be reclaimed to satisfy the budget",
  );
  assert.equal(
    await exists(activeFile),
    true,
    "an active segment cannot be reclaimed",
  );
  assert.ok(
    await findLogForInstance(paths.root, "77777777777777777777777777777777"),
  );
});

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

/**
 * 两个活动 logger 首次并发写入不丢记录或交错正文。
 */
test("两个活动 logger 首次并发写入不丢记录或交错正文", async (t) => {
  const paths = await makePaths(t);
  /**
   * 提供用例可控制的时钟，隔离真实时间推进。
   */
  const clock = () => new Date(2026, 9, 30, 12);
  const first = createFileLogger({
    ...paths,
    instanceId: "88888888888888888888888888888888",
    clock,
  });
  const second = createFileLogger({
    ...paths,
    instanceId: "99999999999999999999999999999999",
    clock,
  });
  t.after(() => Promise.all([first.close(), second.close()]));

  for (let i = 0; i < 25; i += 1) {
    first.emit("server_start");
    second.emit("server_shutdown");
  }
  await Promise.all([first.close(), second.close()]);

  assert.equal(
    first.status().healthy,
    true,
    `first logger must stay healthy: ${JSON.stringify(first.status())}`,
  );
  assert.equal(
    second.status().healthy,
    true,
    `second logger must stay healthy: ${JSON.stringify(second.status())}`,
  );
  assert.equal(first.status().lastErrorCode, null);
  assert.equal(second.status().lastErrorCode, null);
  const files = await logFiles(paths.root);
  assert.equal(files.length, 2);
  const records = await recordsAt(paths.root);
  assert.equal(records.length, 50);
  assert.equal(
    records.filter(
      (record) => record.instance_id === "88888888888888888888888888888888",
    ).length,
    25,
  );
  assert.equal(
    records.filter(
      (record) => record.instance_id === "99999999999999999999999999999999",
    ).length,
    25,
  );
  for (const file of files)
    assert.equal(
      (await readFile(file, "utf8")).trimEnd().split("\n").length,
      25,
    );
  assert.equal(
    await exists(path.join(paths.root, ".codex-trajectory-viewer.lock")),
    false,
    "the final owner must release the lock",
  );
});

/**
 * 两个 Node 进程向同一合成日志根串行写入。
 */
test("两个 Node 进程向同一合成日志根串行写入", async (t) => {
  const paths = await makePaths(t);
  const moduleUrl = new URL("../server-dist/logger.js", import.meta.url).href;
  const childScript = `
    import { createFileLogger } from ${JSON.stringify(moduleUrl)};
    const [root, home, sqliteHome, instanceId] = process.argv.slice(1);
    const logger = createFileLogger({ root, home, sqliteHome, instanceId, clock: () => new Date(2026, 9, 30, 12) });
    for (let i = 0; i < 25; i += 1) logger.emit("server_start");
    await logger.close();
    const status = logger.status();
    if (!status.healthy || status.dropped !== 0 || status.lastErrorCode !== null) process.exitCode = 1;
  `;
  /**
   * 启动本次用例的隔离 Node 子进程。
   */
  const runChild = (instanceId) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          childScript,
          paths.root,
          paths.home,
          paths.sqliteHome,
          instanceId,
        ],
        {
          cwd: paths.base,
          env: { CODEX_HOME: paths.home, CODEX_SQLITE_HOME: paths.sqliteHome },
          stdio: ["ignore", "ignore", "pipe"],
        },
      );
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.once("error", reject);
      child.once("close", (code, signal) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `synthetic logger process ${instanceId} exited with code ${code} signal ${signal}: ${stderr}`,
            ),
          );
      });
    });

  const firstId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const secondId = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  await Promise.all([runChild(firstId), runChild(secondId)]);

  const files = await logFiles(paths.root);
  const records = await recordsAt(paths.root);
  assert.equal(files.length, 2);
  assert.equal(records.length, 50);
  assert.equal(
    records.filter((record) => record.instance_id === firstId).length,
    25,
  );
  assert.equal(
    records.filter((record) => record.instance_id === secondId).length,
    25,
  );
  for (const file of files)
    assert.equal(
      (await readFile(file, "utf8")).trimEnd().split("\n").length,
      25,
    );
  assert.equal(
    await exists(path.join(paths.root, ".codex-trajectory-viewer.lock")),
    false,
  );
});

/**
 * 事件白名单丢弃私有值、非法 ID、默认 debug 和原型名称。
 */
test("事件白名单丢弃私有值、非法 ID、默认 debug 和原型名称", async () => {
  const { records, sink } = memorySink();
  const logger = createAppLogger({
    sink,
    instanceId: FIXED_INSTANCE_IDS,
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => new Date(2026, 9, 30, 12),
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  const secret = "LOG_PRIVACY_SENTINEL_do_not_write";
  logger.emit("request_cancelled", { route: "sessions_list" });
  logger.emit(
    "http_request_terminal",
    {
      route: "sessions_detail",
      status: 200,
      bytes: 10,
      duration_ms: 4,
      outcome: "success",
      classification: "normal",
      body: secret,
      query: secret,
      path: secret,
      session_id: secret,
      title: secret,
      url: secret,
      headers: secret,
      raw_error: secret,
      message: secret,
    },
    {
      operation_id: validUuid,
      request_id: validUuid,
      client_id: secret,
      tab_id: validUuid,
      event_id: secret,
    },
  );
  logger.emit(
    "browser_refresh",
    {
      action: "success",
      outcome: "success",
      duration_ms: 3,
      operation_id: secret,
    },
    { operation_id: secret },
  );
  assert.doesNotThrow(() => logger.emit("__proto__", { body: secret }));
  assert.doesNotThrow(() => logger.emit("constructor", { body: secret }));
  await logger.close();

  assert.equal(
    records.some((record) => record.event === "request_cancelled"),
    false,
    "default info threshold filters debug",
  );
  assert.equal(
    records.some(
      (record) =>
        record.event === "__proto__" || record.event === "constructor",
    ),
    false,
  );
  const request = records.find(
    (record) => record.event === "http_request_terminal",
  );
  assert.ok(request);
  assert.equal(request.operation_id, validUuid);
  assert.equal(request.request_id, validUuid);
  assert.equal(request.tab_id, validUuid);
  assert.equal("client_id" in request, false);
  assert.equal("event_id" in request, false);
  assert.equal("body" in request, false);
  assert.equal("path" in request, false);
  assert.equal("session_id" in request, false);
  assert.equal("title" in request, false);
  assert.equal(
    records.some(
      (record) =>
        record.event === "browser_refresh" && "operation_id" in record,
    ),
    false,
  );
  assert.equal(JSON.stringify(records).includes(secret), false);
  assert.equal(sink.closeCount, 1);
});

/**
 * 有界队列优先丢低优先级，报告健康变化并从写失败恢复。
 */
test("有界队列优先丢低优先级，报告健康变化并从写失败恢复", async () => {
  const entered = deferred();
  const release = deferred();
  const writes = [];
  const { sink } = memorySink(async (record) => {
    writes.push(record.event);
    if (writes.length === 1) {
      entered.resolve();
      await release.promise;
    }
  });
  const logger = createAppLogger({
    sink,
    instanceId: FIXED_INSTANCE_IDS,
    minLevel: "debug",
    maxQueueEvents: 1,
    maxQueueBytes: 4096,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  logger.emit("server_start");
  await entered.promise;
  logger.emit("discovery_complete", { sessions: 4 });
  logger.emit("request_cancelled", { route: "sessions_list" });
  logger.emit("sqlite_source_warning", {
    database: "state_5.sqlite",
    state: "degraded",
    error_code: "sqlite_unavailable",
  });
  assert.equal(logger.status().queued, 1);
  assert.equal(logger.status().dropped, 2);
  assert.equal(logger.status().healthy, false);
  assert.equal(logger.status().lastErrorCode, "queue_full");
  release.resolve();
  await logger.close();
  assert.deepEqual(writes.slice(0, 2), [
    "server_start",
    "sqlite_source_warning",
  ]);
  assert.equal(
    logger.status().healthy,
    true,
    "successful drain restores logger health",
  );

  const byteEntered = deferred();
  const byteRelease = deferred();
  const byteSink = memorySink(async () => {
    byteEntered.resolve();
    await byteRelease.promise;
  });
  const byteLogger = createAppLogger({
    sink: byteSink.sink,
    maxQueueEvents: 100,
    maxQueueBytes: 512,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  byteLogger.emit("server_start");
  await byteEntered.promise;
  for (let index = 0; index < 200; index += 1) byteLogger.emit("server_start");
  assert.ok(
    byteLogger.status().queued < 100,
    "byte limit bounds queued records before the event-count limit is reached",
  );
  assert.ok(byteLogger.status().dropped > 0);
  assert.equal(byteLogger.status().lastErrorCode, "queue_full");
  byteRelease.resolve();
  await byteLogger.close();

  let failed = false;
  const failedWrites = [];
  const recoveredSink = {
    /**
     * 接收本场景的写入记录以验证队列或失败行为。
     */
    async write(record, serialized) {
      if (!failed) {
        failed = true;
        throw new Error("synthetic sink failure");
      }
      failedWrites.push(JSON.parse(serialized));
    },
    /**
     * 执行测试接收器的关闭动作以验证资源回收。
     */
    async close() {},
  };
  const recoveryLogger = createAppLogger({
    sink: recoveredSink,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  recoveryLogger.emit("server_start");
  await waitFor(
    () => recoveryLogger.status().lastErrorCode === "log_write_failed",
    "sink failure did not reach health status",
  );
  assert.equal(recoveryLogger.status().healthy, false);
  recoveryLogger.emit("server_shutdown");
  await waitFor(
    () => failedWrites.some((record) => record.event === "logger_drop_summary"),
    "successful writes did not emit a drop summary",
  );
  await recoveryLogger.close();
  assert.ok(failedWrites.some((record) => record.event === "server_shutdown"));
  assert.ok(
    failedWrites.some((record) => record.event === "logger_drop_summary"),
  );
  assert.equal(recoveryLogger.status().healthy, true);
});

/**
 * 关闭立即拒绝新记录并等待慢接收器收尾。
 */
test("关闭立即拒绝新记录并等待慢接收器收尾", async () => {
  const entered = deferred();
  const release = deferred();
  const writes = [];
  let closeCount = 0;
  const sink = {
    /**
     * 接收本场景的写入记录以验证队列或失败行为。
     */
    async write(record) {
      writes.push(record.event);
      if (writes.length === 1) {
        entered.resolve();
        await release.promise;
      }
    },
    /**
     * 执行测试接收器的关闭动作以验证资源回收。
     */
    async close() {
      closeCount += 1;
    },
  };
  const logger = createAppLogger({
    sink,
    closeTimeoutMs: 500,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  logger.emit("server_start");
  await entered.promise;
  const closing = logger.close(500);
  logger.emit("server_shutdown");
  release.resolve();
  await closing;

  assert.deepEqual(
    writes,
    ["server_start"],
    "records emitted after close begins cannot start a new drain",
  );
  assert.equal(closeCount, 1);
  assert.equal(logger.status().queued, 0);
});
