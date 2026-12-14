import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import {
  assertRoot,
  assertLock,
  sameFile,
  assertNoSidecars,
  assertBeforeDeadline,
} from "./files.js";
export interface LockContext {
  root: string;
  file: string;
  rootInfo: Stats;
  info: Stats;
  deadline: number;
}
function configureDatabase(database: DatabaseSync) {
  database.exec(
    "PRAGMA busy_timeout = 0; PRAGMA journal_mode = MEMORY; PRAGMA cache_spill = OFF",
  );
  if (
    database.prepare("PRAGMA journal_mode").get()?.journal_mode !== "memory" ||
    database.prepare("PRAGMA cache_spill").get()?.cache_spill !== 0
  )
    throw new Error("log_root_unsafe");
}
async function validateBeforeOpen(context: LockContext) {
  const before = await lstat(context.file);
  assertLock(before);
  if (!sameFile(context.info, before)) throw new Error("log_root_unsafe");
  await assertNoSidecars(context.file);
}
async function validateAcquired(context: LockContext) {
  const root = await lstat(context.root);
  const file = await lstat(context.file);
  assertRoot(root);
  assertLock(file);
  if (!sameFile(context.rootInfo, root) || !sameFile(context.info, file))
    throw new Error("log_root_unsafe");
  await assertNoSidecars(context.file);
}
function busyError(error: unknown): boolean {
  const code =
    error && typeof error === "object" && "errcode" in error
      ? error.errcode
      : undefined;
  return code === 5 || code === 6;
}
async function tryExclusive<T>(
  context: LockContext,
  work: () => Promise<T>,
): Promise<{ acquired: false } | { acquired: true; value: T }> {
  let database: DatabaseSync | undefined;
  let acquired = false;
  try {
    await validateBeforeOpen(context);
    database = new DatabaseSync(context.file, {
      enableForeignKeyConstraints: false,
    });
    configureDatabase(database);
    database.exec("BEGIN EXCLUSIVE");
    acquired = true;
    await validateAcquired(context);
    // 不提交、不执行写 SQL；内存 journal 和禁用 spill 保证协调 inode 保持为空。
    return { acquired: true, value: await work() };
  } catch (error) {
    if (acquired || !busyError(error)) throw error;
    return { acquired: false };
  } finally {
    try {
      if (acquired) database?.exec("ROLLBACK");
    } finally {
      database?.close();
    }
  }
}
export async function withExclusiveLock<T>(
  context: LockContext,
  work: () => Promise<T>,
): Promise<T> {
  while (true) {
    assertBeforeDeadline(context.deadline);
    const attempt = await tryExclusive(context, work);
    if (attempt.acquired) return attempt.value;
    const remaining = context.deadline - performance.now();
    if (remaining <= 0) throw new Error("log_write_failed");
    await new Promise((resolve) => setTimeout(resolve, Math.min(8, remaining)));
  }
}
