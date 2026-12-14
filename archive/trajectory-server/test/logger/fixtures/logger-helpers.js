import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const FIXED_INSTANCE_IDS = "abcdef0123456789abcdef0123456789";

export const validUuid = "123e4567-e89b-42d3-a456-426614174000";

/**
 * 准备日志用例的隔离源目录和输出目录。
 */
export async function makePaths(t) {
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
export function hostDate(date) {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * 读取合成日志根中的日期分组。
 */
export async function dateDirectories(root) {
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
export async function logFiles(root) {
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
export async function recordsAt(root) {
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
export async function regularFileBytes(root) {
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
export async function findLogForInstance(root, instanceId) {
  return (await logFiles(root)).find((file) =>
    path.basename(file).includes(`-${instanceId}-`),
  );
}

/**
 * 检查本用例临时路径是否存在。
 */
export async function exists(file) {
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
export function memorySink(onWrite = async () => undefined) {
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
export function deferred() {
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
export async function waitFor(predicate, message) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * 等待异步可观察条件，避免固定长睡眠。
 */
export async function waitForAsync(predicate, message) {
  const deadline = Date.now() + 1000;
  while (!(await predicate())) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * 记录合成文件状态以检查未知文件未被改写。
 */
export async function snapshot(files) {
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
