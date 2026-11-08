import path from "node:path";
import os from "node:os";
import { lstat, realpath } from "node:fs/promises";
import type { FileLogOptions } from "./types.js";

function isFileError(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

export function fileLogPaths(options: FileLogOptions) {
  const configuredRoot = process.env.CTV_LOG_ROOT;
  const root = path.resolve(
    options.root ??
      (configuredRoot?.trim() ? configuredRoot : undefined) ??
      path.join(
        os.homedir(),
        ".local",
        "state",
        "codex-trajectory-viewer",
        "logs",
      ),
  );
  const home = path.resolve(
    options.home ?? process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"),
  );
  const sqliteHome = path.resolve(
    options.sqliteHome ?? process.env.CODEX_SQLITE_HOME ?? home,
  );
  return { root, home, sqliteHome };
}

/**
 * 检查路径相互包含，避免输出覆盖源目录。
 */
function overlaps(left: string, right: string): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return (
    a === b ||
    a.startsWith(`${b}${path.sep}`) ||
    b.startsWith(`${a}${path.sep}`)
  );
}

/**
 * 解析已有祖先，保留尚未创建的尾部路径。
 */
async function resolveThroughMissing(value: string): Promise<string> {
  let candidate = path.resolve(value);
  const suffix: string[] = [];
  while (true) {
    try {
      const real = await realpath(candidate);
      return path.resolve(real, ...suffix.reverse());
    } catch (error) {
      if (!isFileError(error, "ENOENT") && !isFileError(error, "ENOTDIR"))
        throw error;
      const parent = path.dirname(candidate);
      if (parent === candidate) return path.resolve(value);
      suffix.push(path.basename(candidate));
      candidate = parent;
    }
  }
}

/**
 * 拒绝输出路径祖先中的符号链接。
 */
async function rejectSymlinkAncestors(root: string): Promise<void> {
  const absolute = path.resolve(root);
  const parts = absolute.split(path.sep).filter(Boolean);
  let current = path.parse(absolute).root;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink())
        throw new Error("log_root_unsafe");
    } catch (error) {
      if (isFileError(error, "ENOENT")) break;
      throw error;
    }
  }
}

/**
 * 在创建日志前拒绝与源目录相交或别名重叠。
 */
export async function assertLogRootSafe(
  root: string,
  home: string,
  sqliteHome: string,
): Promise<void> {
  const absoluteRoot = path.resolve(root);
  const sources = [path.resolve(home), path.resolve(sqliteHome)];
  const [resolvedRoot, ...resolvedSources] = await Promise.all(
    [absoluteRoot, ...sources].map(resolveThroughMissing),
  );
  if (
    sources.some((source) => overlaps(absoluteRoot, source)) ||
    resolvedSources.some((source) => overlaps(resolvedRoot, source))
  ) {
    throw new Error("log_root_unsafe");
  }
  await rejectSymlinkAncestors(absoluteRoot);
  try {
    const info = await lstat(absoluteRoot);
    if (info.isSymbolicLink() || !info.isDirectory())
      throw new Error("log_root_unsafe");
  } catch (error) {
    if (!isFileError(error, "ENOENT")) throw error;
  }
}
