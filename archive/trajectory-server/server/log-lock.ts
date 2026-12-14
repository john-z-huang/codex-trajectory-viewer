/** 同一 inode 的普通 fd 关闭可能释放 POSIX 锁，因此创建、持锁和关闭必须一起排队。 */
import { lstat } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  assertRoot,
  sameFile,
  assertNoSidecars,
  ensureLockFile,
} from "./log-lock/files.js";
import { withProcessTurn } from "./log-lock/queue.js";
import { withExclusiveLock } from "./log-lock/exclusive.js";
export const LOG_LOCK_FILE = ".codex-trajectory-viewer-coordination.sqlite";
export async function withLogWriteLock<T>(
  root: string,
  waitMs: number,
  work: () => Promise<T>,
): Promise<T> {
  const deadline = performance.now() + waitMs;
  const rootInfo = await lstat(root);
  assertRoot(rootInfo);
  return withProcessTurn(
    `${rootInfo.dev}:${rootInfo.ino}`,
    deadline,
    async () => {
      const current = await lstat(root);
      assertRoot(current);
      if (!sameFile(rootInfo, current)) throw new Error("log_root_unsafe");
      const file = path.join(root, LOG_LOCK_FILE);
      await assertNoSidecars(file);
      const info = await ensureLockFile(file, deadline);
      await assertNoSidecars(file);
      return withExclusiveLock({ root, file, rootInfo, info, deadline }, work);
    },
  );
}
