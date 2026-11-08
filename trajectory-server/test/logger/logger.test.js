import assert from "node:assert/strict";
import { test } from "node:test";
import { lstat, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createFileLogger,
  DEFAULT_LOG_LIMITS,
} from "../../server-dist/logger.js";
import {
  makePaths,
  hostDate,
  dateDirectories,
  logFiles,
  recordsAt,
} from "./fixtures/logger-helpers.js";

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
