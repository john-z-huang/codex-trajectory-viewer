import { chmod, lstat, mkdir, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { errorCode, snapshotError } from "./errors.js";
import { SNAPSHOT_NAMESPACE, type SQLiteSnapshotOptions } from "./model.js";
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
      const resolved = await realpath(candidate);
      return path.resolve(resolved, ...suffix.reverse());
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ENOENT" && code !== "ENOTDIR")
        throw snapshotError(
          code ?? "EACCES",
          "SQLite snapshot path is unavailable",
        );
      const parent = path.dirname(candidate);
      if (parent === candidate) return path.resolve(value);
      suffix.push(path.basename(candidate));
      candidate = parent;
    }
  }
}

/**
 * 限定私有临时命名空间并拒绝来源重叠。
 */
async function namespaceParent(
  options: SQLiteSnapshotOptions,
): Promise<string> {
  const configuredTempRoot = path.resolve(options.tempRoot ?? os.tmpdir());
  let tempParent: string;
  try {
    tempParent = await realpath(configuredTempRoot);
  } catch (error) {
    throw snapshotError(
      errorCode(error) ?? "EACCES",
      "SQLite snapshot directory is unavailable",
    );
  }
  const parentInfo = await lstat(tempParent, { bigint: true }).catch(
    (error) => {
      throw snapshotError(
        errorCode(error) ?? "EACCES",
        "SQLite snapshot directory is unavailable",
      );
    },
  );
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink())
    throw snapshotError("EACCES", "SQLite snapshot directory is unsafe");

  return tempParent;
}
async function existingNamespaceInfo(namespace: string) {
  const existingNamespace = await lstat(namespace, { bigint: true }).catch(
    (error) => {
      if (errorCode(error) === "ENOENT") return null;
      throw snapshotError(
        errorCode(error) ?? "EACCES",
        "SQLite snapshot directory is unavailable",
      );
    },
  );
  if (
    existingNamespace &&
    (!existingNamespace.isDirectory() || existingNamespace.isSymbolicLink())
  ) {
    throw snapshotError("EACCES", "SQLite snapshot directory is unsafe");
  }

  return existingNamespace;
}
function protectedRoots(options: SQLiteSnapshotOptions): string[] {
  const defaultLogRoot =
    options.defaultLogRoot ??
    path.join(
      os.homedir(),
      ".local",
      "state",
      "codex-trajectory-viewer",
      "logs",
    );
  return [
    options.codexHome,
    options.sqliteHome,
    process.env.CODEX_HOME,
    process.env.CODEX_SQLITE_HOME,
    defaultLogRoot,
    ...(options.additionalProtectedRoots ?? []),
  ].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
}
async function assertProtectedRoots(
  namespace: string,
  options: SQLiteSnapshotOptions,
) {
  const resolvedNamespace = await resolveThroughMissing(namespace);
  for (const root of protectedRoots(options)) {
    const resolvedRoot = await resolveThroughMissing(root);
    if (overlaps(resolvedNamespace, resolvedRoot))
      throw snapshotError(
        "EACCES",
        "SQLite snapshot directory overlaps a protected root",
      );
  }
}
export async function safeNamespace(
  options: SQLiteSnapshotOptions,
): Promise<string> {
  const parent = await namespaceParent(options);
  const namespace = path.join(parent, SNAPSHOT_NAMESPACE);
  const existingNamespace = await existingNamespaceInfo(namespace);
  await assertProtectedRoots(namespace, options);
  if (
    existingNamespace &&
    typeof process.getuid === "function" &&
    existingNamespace.uid !== BigInt(process.getuid())
  ) {
    throw snapshotError(
      "EACCES",
      "SQLite snapshot directory is not owned by this user",
    );
  }
  return namespace;
}

/**
 * 创建或校验私有快照目录权限。
 */
export async function ensurePrivateNamespace(namespace: string): Promise<void> {
  await mkdir(namespace, { mode: 0o700 }).catch((error) => {
    if (errorCode(error) !== "EEXIST")
      throw snapshotError(
        errorCode(error) ?? "EACCES",
        "SQLite snapshot directory is unavailable",
      );
  });
  const info = await lstat(namespace, { bigint: true }).catch((error) => {
    throw snapshotError(
      errorCode(error) ?? "EACCES",
      "SQLite snapshot directory is unavailable",
    );
  });
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (typeof process.getuid === "function" &&
      info.uid !== BigInt(process.getuid()))
  ) {
    throw snapshotError("EACCES", "SQLite snapshot directory is unsafe");
  }
  if ((info.mode & 0o777n) !== 0o700n)
    await chmod(namespace, 0o700).catch((error) => {
      throw snapshotError(
        errorCode(error) ?? "EACCES",
        "SQLite snapshot directory cannot be made private",
      );
    });
}
