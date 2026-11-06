import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { access, mkdir, mkdtemp, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function assertSafeHarnessPath(targetPath) {
  const defaultCodexHome = path.join(os.homedir(), ".codex");
  const codexHome = process.env.CODEX_HOME || defaultCodexHome;
  const sqliteHome = process.env.CODEX_SQLITE_HOME || codexHome;
  const candidate = await canonicalPath(targetPath);
  const protectedPaths = await Promise.all(
    [...new Set([defaultCodexHome, codexHome, sqliteHome])].map(canonicalPath),
  );
  const overlapsProtectedPath = protectedPaths.some(
    (protectedPath) =>
      overlaps(candidate, protectedPath) || overlaps(protectedPath, candidate),
  );
  if (overlapsProtectedPath) {
    throw new Error(
      "Browser artifacts or temporary path overlaps CODEX_HOME/CODEX_SQLITE_HOME; choose a separate BROWSER_ARTIFACT_DIR or TMPDIR",
    );
  }
}

async function canonicalPath(targetPath) {
  const absolute = path.resolve(targetPath);
  let existing = absolute;
  const suffix = [];
  while (!(await pathExists(existing))) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    suffix.unshift(path.basename(existing));
    existing = parent;
  }
  return path.join(await realpath(existing), ...suffix);
}

export async function pathExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function overlaps(left, right) {
  const relative = path.relative(left, right);
  return (
    relative === "" ||
    (!relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

export const PROJECT_ROOT = path.resolve(
  fileURLToPath(new URL("../../../", import.meta.url)),
);
export const WEB_ROOT = path.join(PROJECT_ROOT, "trajectory-web");
export const SERVER_ROOT = path.join(PROJECT_ROOT, "trajectory-server");

export function throwIfAborted(signal) {
  if (signal?.aborted)
    throw signal.reason ?? new Error("Browser harness startup was interrupted");
}

export async function prepareHarnessWorkspace({ artifactRoot, label, signal }) {
  throwIfAborted(signal);
  const outputRoot = path.resolve(
    artifactRoot ?? path.join(PROJECT_ROOT, ".browser-artifacts"),
  );
  await assertSafeHarnessPath(outputRoot);
  throwIfAborted(signal);
  // TMPDIR 也可能位于受保护目录；必须先核验，才能创建临时来源。
  await assertSafeHarnessPath(os.tmpdir());
  throwIfAborted(signal);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runId = label + "-" + timestamp + "-" + randomUUID().slice(0, 8);
  const tempRoot = await mkdtemp(
    path.join(os.tmpdir(), "codex-trajectory-viewer-" + label + "-"),
  );
  // 分配成功后立即交还调用方登记所有权，后续可能失败的操作由其负责清理。
  return { runId, artifactDir: path.join(outputRoot, runId), tempRoot };
}

export async function prepareArtifactDirectory(paths, signal) {
  // 再核验已创建的实际路径，覆盖符号链接或临时目录映射变化。
  await assertSafeHarnessPath(paths.tempRoot);
  throwIfAborted(signal);
  await mkdir(paths.artifactDir, { recursive: true });
  throwIfAborted(signal);
}
