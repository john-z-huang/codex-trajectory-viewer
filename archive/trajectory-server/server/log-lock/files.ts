import { constants, type Stats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { performance } from "node:perf_hooks";
type FileInfo = Stats;
export function sameFile(left: FileInfo, right: FileInfo): boolean {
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
export function assertRoot(info: FileInfo): void {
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
export function assertLock(info: FileInfo): void {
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
export async function assertNoSidecars(file: string): Promise<void> {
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

export function assertBeforeDeadline(deadline: number) {
  if (performance.now() >= deadline) throw new Error("log_write_failed");
}
async function createLockFile(file: string): Promise<boolean> {
  let created: Awaited<ReturnType<typeof open>> | undefined;
  try {
    created = await open(
      file,
      constants.O_CREAT |
        constants.O_EXCL |
        constants.O_WRONLY |
        (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    const info = await created.stat();
    if (info.nlink === 0) return true;
    assertLock(info);
  } catch (error) {
    if (!(
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "EEXIST"
    ))
      throw error;
  } finally {
    await created?.close();
  }
  return false;
}
export async function ensureLockFile(
  file: string,
  deadline: number,
): Promise<Stats> {
  while (true) {
    assertBeforeDeadline(deadline);
    if (await createLockFile(file)) continue;
    let info: Stats;
    try {
      info = await lstat(file);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      )
        continue;
      throw error;
    }
    assertLock(info);
    return info;
  }
}
