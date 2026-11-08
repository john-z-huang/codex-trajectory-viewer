import type { BigIntStats } from "node:fs";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type { LogFileDescriptor } from "../types.js";
import { LogReadError } from "./errors.js";
import { checkRootStillMatches, isWithin, sameIdentity } from "./filesystem.js";
import { MAX_LOG_BYTES, READ_ONLY_NO_FOLLOW } from "./limits.js";
import type { LogReadContext, OpenSnapshot, RootContext } from "./model.js";

interface FileObservation {
  pathInfo: BigIntStats;
  handleStats: BigIntStats;
  canonical: string;
}

function samePath(
  root: RootContext,
  descriptor: LogFileDescriptor,
  observation: FileObservation,
): boolean {
  const { pathInfo, handleStats, canonical } = observation;
  return (
    pathInfo.isFile() &&
    !pathInfo.isSymbolicLink() &&
    pathInfo.nlink === 1n &&
    sameIdentity(pathInfo, handleStats) &&
    canonical === descriptor.filePath &&
    path.dirname(canonical) === descriptor.datePath &&
    isWithin(root.path, canonical)
  );
}

async function verifyDirectory(
  root: RootContext,
  descriptor: LogFileDescriptor,
): Promise<void> {
  try {
    const directory = await lstat(descriptor.datePath, { bigint: true });
    const canonical = await realpath(descriptor.datePath);
    if (
      !directory.isDirectory() ||
      directory.isSymbolicLink() ||
      canonical !== descriptor.datePath ||
      String(directory.dev) !== descriptor.dateDev ||
      String(directory.ino) !== descriptor.dateIno ||
      !isWithin(root.path, canonical)
    )
      throw new LogReadError(
        409,
        "stale_revision",
        "The log directory changed while it was being opened.",
      );
  } catch (error) {
    if (error instanceof LogReadError) throw error;
    throw new LogReadError(
      409,
      "stale_revision",
      "The log directory changed while it was being opened.",
    );
  }
}

async function validatedSnapshot(
  root: RootContext,
  descriptor: LogFileDescriptor,
  handle: FileHandle,
): Promise<OpenSnapshot> {
  const stats = await handle.stat({ bigint: true });
  if (
    !stats.isFile() ||
    stats.nlink !== 1n ||
    String(stats.dev) !== descriptor.dev ||
    String(stats.ino) !== descriptor.ino
  )
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being opened.",
    );
  const pathInfo = await lstat(descriptor.filePath, { bigint: true });
  const canonical = await realpath(descriptor.filePath);
  if (!samePath(root, descriptor, { pathInfo, handleStats: stats, canonical }))
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being opened.",
    );
  await checkRootStillMatches(root);
  const size = Number(stats.size);
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_LOG_BYTES)
    throw new LogReadError(
      413,
      "log_too_large",
      "The log file is too large to read safely.",
    );
  return {
    handle,
    size,
    mtime: new Date(Number(stats.mtimeNs) / 1_000_000).toISOString(),
    dev: String(stats.dev),
    ino: String(stats.ino),
    nlink: Number(stats.nlink),
  };
}

/** 重新校验目录、路径和 fd 身份；返回的大小是不可扩展的本次读取边界。 */
export async function openVerifiedFile(
  root: RootContext,
  descriptor: LogFileDescriptor,
): Promise<OpenSnapshot> {
  if (
    !isWithin(root.path, descriptor.filePath) ||
    path.dirname(descriptor.filePath) !== descriptor.datePath
  )
    throw new LogReadError(
      404,
      "log_not_found",
      "The requested log file is unavailable.",
    );
  await checkRootStillMatches(root);
  await verifyDirectory(root, descriptor);
  let handle: FileHandle;
  try {
    handle = await open(descriptor.filePath, READ_ONLY_NO_FOLLOW);
  } catch {
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being opened.",
    );
  }
  try {
    return await validatedSnapshot(root, descriptor, handle);
  } catch (error) {
    await handle.close().catch(() => undefined);
    if (error instanceof LogReadError) throw error;
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being opened.",
    );
  }
}

export async function verifyStillCurrent(
  context: LogReadContext,
  expectedSize: number,
): Promise<void> {
  const { root, file, opened } = context;
  await checkRootStillMatches(root);
  const [handleStats, pathInfo, canonical] = await Promise.all([
    opened.handle.stat({ bigint: true }),
    lstat(file.filePath, { bigint: true }),
    realpath(file.filePath),
  ]).catch(() => {
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being read.",
    );
  });
  if (
    !handleStats.isFile() ||
    handleStats.nlink !== 1n ||
    !samePath(root, file, { pathInfo, handleStats, canonical }) ||
    Number(handleStats.size) < expectedSize
  )
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being read.",
    );
}
