import { lstat, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { errorCode, snapshotError } from "./errors.js";
import type {
  FileFingerprint,
  SourceFingerprint,
  SQLiteSourceIdentity,
} from "./model.js";
async function fingerprintFile(
  filePath: string,
  sourceRoot: string,
  optional: boolean,
): Promise<FileFingerprint | null> {
  let info;
  try {
    info = await lstat(filePath, { bigint: true });
  } catch (error) {
    if (optional && errorCode(error) === "ENOENT") return null;
    throw snapshotError(
      errorCode(error) ?? "EACCES",
      "SQLite source file is unavailable",
    );
  }
  if (info.isSymbolicLink())
    throw snapshotError(
      "SQLITE_CANTOPEN",
      "SQLite source file escapes CODEX_SQLITE_HOME",
    );
  if (!info.isFile())
    throw snapshotError(
      "SQLITE_CANTOPEN",
      "SQLite source file is not a regular file",
    );
  const resolved = await realpath(filePath).catch((error) => {
    throw snapshotError(
      errorCode(error) ?? "SQLITE_CANTOPEN",
      "SQLite source file is unavailable",
    );
  });
  if (path.dirname(resolved) !== sourceRoot)
    throw snapshotError(
      "SQLITE_CANTOPEN",
      "SQLite source file escapes CODEX_SQLITE_HOME",
    );
  return {
    dev: String(info.dev),
    ino: String(info.ino),
    size: String(info.size),
    mtimeNs: String(info.mtimeNs),
    ctimeNs: String(info.ctimeNs),
    mode: String(info.mode),
    nlink: String(info.nlink),
  };
}

/**
 * 记录主库、WAL 与不安全伴随文件的来源状态。
 */
export async function sourceFingerprint(
  sourceRoot: string,
  filename: string,
): Promise<SourceFingerprint> {
  const main = await fingerprintFile(
    path.join(sourceRoot, filename),
    sourceRoot,
    false,
  );
  if (!main) throw snapshotError("ENOENT", "SQLite database is not present");
  const wal = await fingerprintFile(
    path.join(sourceRoot, `${filename}-wal`),
    sourceRoot,
    true,
  );
  const journal = await fingerprintFile(
    path.join(sourceRoot, `${filename}-journal`),
    sourceRoot,
    true,
  );
  if (journal && BigInt(journal.size) > 0n)
    throw snapshotError(
      "SQLITE_BUSY",
      "SQLite source has an active rollback journal",
    );
  return { main, wal, journal };
}

/**
 * 判断复制前后来源状态是否一致。
 */
export function sameFingerprint(
  left: SourceFingerprint,
  right: SourceFingerprint,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * 提取可绑定到版本的来源身份。
 */
export function sourceIdentity(main: FileFingerprint): SQLiteSourceIdentity {
  const token = createHash("sha256")
    .update(`${main.dev}:${main.ino}`)
    .digest("hex");
  return { dev: main.dev, ino: main.ino, token };
}
