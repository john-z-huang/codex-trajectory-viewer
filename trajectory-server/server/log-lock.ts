/**
 * 使用私有协调文件串行化日志写入且保留稳定文件身份。
 */
import { constants, type Stats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";

export const LOG_LOCK_FILE = ".codex-trajectory-viewer-coordination.sqlite";
const processTurns = new Map<string, Promise<void>>();
type FileInfo = Stats;

/**
 * 比较文件身份，避免路径替换后沿用旧句柄。
 */
function sameFile(left: FileInfo, right: FileInfo): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

/**
 * 确认协调文件由当前用户持有。
 */
function owned(info: FileInfo): boolean {
  return typeof process.getuid !== "function" || info.uid === process.getuid();
}

/**
 * 校验日志根目录身份和私有权限。
 */
function assertRoot(info: FileInfo): void {
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    !owned(info) ||
    (info.mode & 0o777) !== 0o700
  )
    throw new Error("log_root_unsafe");
}

/**
 * 校验协调文件类型、权限及稳定身份。
 */
function assertLock(info: FileInfo): void {
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    !owned(info) ||
    info.nlink !== 1 ||
    info.size !== 0 ||
    (info.mode & 0o777) !== 0o600
  )
    throw new Error("log_root_unsafe");
}

/**
 * 拒绝协调文件现有的 SQLite 伴随文件。
 */
async function assertNoSidecars(file: string): Promise<void> {
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    try {
      await lstat(file + suffix);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    throw new Error("log_root_unsafe");
  }
}

/**
 * 等待同进程日志临界区并限制等待时间。
 */
async function waitForTurn(
  turn: Promise<void>,
  deadline: number,
): Promise<void> {
  const remaining = deadline - performance.now();
  if (remaining <= 0) throw new Error("log_write_failed");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      turn,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("log_write_failed")),
          remaining,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 持有跨进程独占锁执行一次日志写入并确保释放。 The persistent empty inode carries an OS lock, never a PID or lease. */
export async function withLogWriteLock<T>(
  root: string,
  waitMs: number,
  work: () => Promise<T>,
): Promise<T> {
  const deadline = performance.now() + waitMs;
  const rootInfo = await lstat(root);
  assertRoot(rootInfo);
  const key = `${rootInfo.dev}:${rootInfo.ino}`;
  const previous = processTurns.get(key) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const turn = previous.then(() => held);
  processTurns.set(key, turn);
  let entered = false;
  /**
   * 释放同进程队列名额并清除仍属于本请求的排队状态。
   */
  const finish = (): void => {
    release();
    if (processTurns.get(key) === turn) processTurns.delete(key);
  };
  try {
    // Closing any ordinary fd for this inode can cancel POSIX locks held by
    // this process. Serialize creation, SQLite open, work and close together.
    await waitForTurn(previous, deadline);
    entered = true;
    const currentRoot = await lstat(root);
    assertRoot(currentRoot);
    if (!sameFile(rootInfo, currentRoot)) throw new Error("log_root_unsafe");
    const file = path.join(root, LOG_LOCK_FILE);
    await assertNoSidecars(file);
    let info: FileInfo | undefined;
    while (!info) {
      if (performance.now() >= deadline) throw new Error("log_write_failed");
      let created: Awaited<ReturnType<typeof open>> | undefined;
      let removed = false;
      try {
        created = await open(
          file,
          constants.O_CREAT |
            constants.O_EXCL |
            constants.O_WRONLY |
            (constants.O_NOFOLLOW ?? 0),
          0o600,
        );
        const opened = await created.stat();
        removed = opened.nlink === 0;
        if (!removed) assertLock(opened);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      } finally {
        await created?.close();
      }
      if (removed) continue;
      try {
        info = await lstat(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (info) assertLock(info);
    }
    await assertNoSidecars(file);
    while (true) {
      if (performance.now() >= deadline) throw new Error("log_write_failed");
      let database: DatabaseSync | undefined;
      let acquired = false;
      try {
        // Recheck before every open, including a retry after another writer.
        const beforeOpen = await lstat(file);
        assertLock(beforeOpen);
        if (!sameFile(info, beforeOpen)) throw new Error("log_root_unsafe");
        await assertNoSidecars(file);
        database = new DatabaseSync(file, {
          enableForeignKeyConstraints: false,
        });
        database.exec(
          "PRAGMA busy_timeout = 0; PRAGMA journal_mode = MEMORY; PRAGMA cache_spill = OFF",
        );
        if (
          database.prepare("PRAGMA journal_mode").get()?.journal_mode !==
            "memory" ||
          database.prepare("PRAGMA cache_spill").get()?.cache_spill !== 0
        )
          throw new Error("log_root_unsafe");
        database.exec("BEGIN EXCLUSIVE");
        acquired = true;
        const latestRoot = await lstat(root);
        const latest = await lstat(file);
        assertRoot(latestRoot);
        assertLock(latest);
        if (!sameFile(rootInfo, latestRoot) || !sameFile(info, latest))
          throw new Error("log_root_unsafe");
        await assertNoSidecars(file);
        // This connection never commits or executes SQL writes. Memory-only
        // journaling and disabled spill keep even first-open pages off disk.
        return await work();
      } catch (error) {
        const code =
          typeof error === "object" && error !== null && "errcode" in error
            ? error.errcode
            : undefined;
        if (acquired || (code !== 5 && code !== 6)) throw error;
      } finally {
        try {
          if (acquired) database?.exec("ROLLBACK");
        } finally {
          database?.close();
        }
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new Error("log_write_failed");
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(8, remaining)),
      );
    }
  } finally {
    if (entered) finish();
    else void previous.then(finish);
  }
}
