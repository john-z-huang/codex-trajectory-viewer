import { chmod, mkdtemp, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { errorCode, snapshotError } from "./errors.js";
import { safeNamespace, ensurePrivateNamespace } from "./namespace.js";
import {
  sourceFingerprint,
  sameFingerprint,
  sourceIdentity,
} from "./source.js";
import { copyPrivate } from "./copy.js";
import {
  ALLOWED_SQLITE_DATABASES,
  DEFAULT_MAX_ATTEMPTS,
  type SQLiteSnapshotOptions,
  type SnapshotRead,
  type SnapshotSource,
  type SourceFingerprint,
} from "./model.js";

type StableResult<T> = { changed: true } | { changed: false; value: T };
async function withStableSource<T>(
  source: SnapshotSource,
  before: SourceFingerprint,
  work: () => T | Promise<T>,
): Promise<StableResult<T>> {
  let value: T;
  try {
    value = await work();
  } catch (error) {
    const after = await sourceFingerprint(source.sourceRoot, source.filename);
    if (!sameFingerprint(before, after)) return { changed: true };
    throw error;
  }
  const after = await sourceFingerprint(source.sourceRoot, source.filename);
  return sameFingerprint(before, after)
    ? { changed: false, value }
    : { changed: true };
}
async function copySnapshot(
  source: SnapshotSource,
  before: SourceFingerprint,
  destination: string,
) {
  await copyPrivate(path.join(source.sourceRoot, source.filename), destination);
  if (before.wal)
    await copyPrivate(
      path.join(source.sourceRoot, `${source.filename}-wal`),
      `${destination}-wal`,
    );
}
async function snapshotDirectory(namespace: string): Promise<string> {
  return mkdtemp(path.join(namespace, "snapshot-")).catch((error) => {
    throw snapshotError(
      errorCode(error) ?? "EACCES",
      "SQLite snapshot directory could not be created",
    );
  });
}
async function captureAttempt<T>(
  source: SnapshotSource,
  read: SnapshotRead<T>,
) {
  const before = await sourceFingerprint(source.sourceRoot, source.filename);
  const directory = await snapshotDirectory(source.namespace);
  try {
    await chmod(directory, 0o700).catch((error) => {
      throw snapshotError(
        errorCode(error) ?? "EACCES",
        "SQLite snapshot directory cannot be made private",
      );
    });
    const file = path.join(directory, source.filename);
    const copied = await withStableSource(source, before, () =>
      copySnapshot(source, before, file),
    );
    if (copied.changed) return { changed: true } as const;
    const identity = sourceIdentity(before.main);
    const result = await withStableSource(source, before, () =>
      read(file, identity),
    );
    if (result.changed) return { changed: true } as const;
    return { changed: false, value: result.value, identity } as const;
  } finally {
    // 读取和回调已结束；清理失败不替换原始来源或读取错误。
    await rm(directory, { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
}
function attemptLimit(configured: number | undefined): number {
  const count = configured ?? DEFAULT_MAX_ATTEMPTS;
  return Math.max(
    1,
    Math.min(4, Number.isSafeInteger(count) ? count : DEFAULT_MAX_ATTEMPTS),
  );
}
export async function createSQLiteSnapshot<T>(
  filename: string,
  options: SQLiteSnapshotOptions,
  read: SnapshotRead<T>,
) {
  if (!(ALLOWED_SQLITE_DATABASES as readonly string[]).includes(filename))
    throw snapshotError(
      "SQLITE_CANTOPEN",
      "SQLite database is not allowlisted",
    );
  const namespace = await safeNamespace(options);
  await ensurePrivateNamespace(namespace);
  const sourceRoot = await realpath(options.sqliteHome).catch((error) => {
    throw snapshotError(
      errorCode(error) ?? "ENOENT",
      "SQLite source root is unavailable",
    );
  });
  const source = { filename, namespace, sourceRoot };
  const maxAttempts = attemptLimit(options.maxAttempts);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const result = await captureAttempt(source, read);
    if (!result.changed)
      return { value: result.value, identity: result.identity };
  }
  throw snapshotError(
    "SQLITE_BUSY",
    "SQLite source changed during snapshot read",
  );
}
