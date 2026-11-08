import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * 创建隔离 rollout 来源及用例清理入口。
 */
export async function createRolloutHome(t, prefix = "codex-viewer-reader-") {
  const home = await mkdtemp(path.join(os.tmpdir(), prefix));
  const directory = path.join(home, "sessions", "2026", "10", "29");
  await mkdir(directory, { recursive: true });
  t.after(() => rm(home, { recursive: true, force: true }));
  return { home, directory };
}
