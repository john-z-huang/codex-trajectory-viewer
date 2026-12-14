import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  readdir,
  rm,
} from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";

export const SNAPSHOT_NAMESPACE = "codex-trajectory-viewer-sqlite-snapshots";

/**
 * 创建合成源和临时输出的独立沙箱。
 */
export async function makeSandbox(t) {
  const base = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-sqlite-snapshot-test-"),
  );
  await chmod(base, 0o700);
  const sandbox = {
    base,
    tempRoot: base,
    home: path.join(base, "codex-home"),
    sqliteHome: path.join(base, "sqlite-home"),
    logRoot: path.join(base, "logs"),
    writers: [],
  };
  await Promise.all(
    [sandbox.home, sandbox.sqliteHome, sandbox.logRoot].map((directory) =>
      mkdir(directory, { mode: 0o700 }),
    ),
  );
  t.after(async () => {
    for (const database of sandbox.writers) {
      try {
        database.close();
      } catch {
        /* The test may close its writer before cleanup. */
      }
    }
    await rm(base, { recursive: true, force: true });
  });
  return sandbox;
}

/**
 * 将快照输出限定在本用例私有目录。
 */
export function snapshotOptions(sandbox, overrides = {}) {
  return {
    codexHome: sandbox.home,
    sqliteHome: sandbox.sqliteHome,
    tempRoot: sandbox.tempRoot,
    defaultLogRoot: sandbox.logRoot,
    ...overrides,
  };
}

/**
 * 创建本用例的隔离 SQLite fixture。
 */
export function createDatabase(filename, values = ["synthetic row"]) {
  const database = new DatabaseSync(filename);
  database.exec("CREATE TABLE sample (value TEXT NOT NULL)");
  const insert = database.prepare("INSERT INTO sample(value) VALUES (?)");
  for (const value of values) insert.run(value);
  return database;
}

/**
 * 保持合成 WAL 写入者以覆盖活跃数据库读取。
 */
export function openWalWriter(filename) {
  const database = new DatabaseSync(filename);
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA wal_autocheckpoint = 0");
  return database;
}

/**
 * 从私有合成数据库副本读取断言值。
 */
export function valuesFrom(database) {
  return database
    .prepare("SELECT value FROM sample ORDER BY rowid")
    .all()
    .map((row) => row.value);
}

/**
 * 检查本用例临时路径是否存在。
 */
export async function exists(filename) {
  try {
    await lstat(filename);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * 计算单个合成源文件的内容摘要。
 */
export async function fileHash(filename) {
  return createHash("sha256")
    .update(await readFile(filename))
    .digest("hex");
}

/**
 * 确认读取后没有遗留本次私有快照目录。
 */
export async function assertNoSnapshotDirectories(sandbox) {
  const namespace = path.join(sandbox.tempRoot, SNAPSHOT_NAMESPACE);
  if (!(await exists(namespace))) return;
  const entries = await readdir(namespace);
  assert.equal(
    entries.some((entry) => entry.startsWith("snapshot-")),
    false,
    "temporary SQLite copies must be removed",
  );
}
