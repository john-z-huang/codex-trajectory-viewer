import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, opendir, realpath } from "node:fs/promises";
import path from "node:path";
import type {
  LogFile,
  LogFileDescriptor,
  LogList,
  LogSource,
} from "../types.js";
import { LogReadError } from "./errors.js";
import {
  checkRootStillMatches,
  isWithin,
  realRoot,
  safeDirectory,
} from "./filesystem.js";
import { DATE_NAME, LOG_NAME, MAX_SCAN_ENTRIES, SOURCES } from "./limits.js";
import type { RootContext } from "./model.js";

interface DateDirectory {
  path: string;
  dev: string;
  ino: string;
  date: string;
}

function makeId(date: string, name: string): string {
  return createHash("sha256")
    .update(date)
    .update("\0")
    .update(name)
    .digest("base64url");
}

function validCalendarDate(value: string): boolean {
  if (!DATE_NAME.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parseName(name: string) {
  const match = LOG_NAME.exec(name);
  if (!match) return null;
  const segment = Number(match[3]);
  if (!Number.isSafeInteger(segment) || segment < 1) return null;
  const source: LogSource | undefined = [...SOURCES].find(
    (source) => source === match[1],
  );
  return source ? { source, instanceId: match[2], segment } : null;
}

export function toPublic(file: LogFileDescriptor): LogFile {
  return {
    id: file.id,
    date: file.date,
    source: file.source,
    instanceId: file.instanceId,
    segment: file.segment,
    name: file.name,
    size: file.size,
    modifiedAt: file.modifiedAt,
  };
}

async function descriptorStats(
  root: RootContext,
  directory: DateDirectory,
  filePath: string,
): Promise<BigIntStats | null> {
  const info = await lstat(filePath, { bigint: true });
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n) return null;
  const canonical = await realpath(filePath);
  if (
    canonical !== filePath ||
    !isWithin(root.path, canonical) ||
    path.dirname(canonical) !== directory.path
  )
    return null;
  return info;
}

async function safeDescriptor(
  root: RootContext,
  directory: DateDirectory,
  name: string,
): Promise<LogFileDescriptor | null> {
  const parsed = parseName(name);
  if (!parsed) return null;
  const filePath = path.join(directory.path, name);
  try {
    const info = await descriptorStats(root, directory, filePath);
    if (!info) return null;
    const size = Number(info.size);
    if (!Number.isSafeInteger(size) || size < 0) return null;
    return {
      id: makeId(directory.date, name),
      date: directory.date,
      ...parsed,
      name,
      size,
      modifiedAt: new Date(Number(info.mtimeNs) / 1_000_000).toISOString(),
      filePath,
      datePath: directory.path,
      dateDev: directory.dev,
      dateIno: directory.ino,
      dev: String(info.dev),
      ino: String(info.ino),
    };
  } catch {
    return null;
  } // 发现阶段保留可用文件，失败项由调用者计入告警。
}

class LogDiscovery {
  private scannedEntries = 0;
  private warnings = 0;
  private readonly files: LogFileDescriptor[] = [];
  constructor(private readonly root: RootContext) {}

  private countEntry(): void {
    this.scannedEntries += 1;
    if (this.scannedEntries > MAX_SCAN_ENTRIES)
      throw new LogReadError(
        503,
        "scan_limit",
        `The log directory contains more than ${MAX_SCAN_ENTRIES} entries.`,
      );
  }

  private async scanDirectory(directory: DateDirectory): Promise<void> {
    const children = await opendir(directory.path).catch(() => null);
    if (!children) {
      this.warnings += 1;
      return;
    }
    for await (const child of children) {
      this.countEntry();
      if (!LOG_NAME.test(child.name)) continue;
      const descriptor = await safeDescriptor(this.root, directory, child.name);
      if (descriptor) this.files.push(descriptor);
      else this.warnings += 1;
    }
  }

  async run() {
    const directory = await opendir(this.root.path).catch(() => {
      throw new LogReadError(
        503,
        "log_root_unavailable",
        "The configured log root cannot be read.",
      );
    });
    for await (const entry of directory) {
      this.countEntry();
      if (!validCalendarDate(entry.name)) continue;
      const child = await safeDirectory(this.root, entry.name);
      if (child) await this.scanDirectory({ ...child, date: entry.name });
      else this.warnings += 1;
    }
    await checkRootStillMatches(this.root);
    this.files.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        a.source.localeCompare(b.source) ||
        a.instanceId.localeCompare(b.instanceId) ||
        a.segment - b.segment,
    );
    return { root: this.root, files: this.files, warnings: this.warnings };
  }
}

export async function discoverLogs(logRoot: string): Promise<LogList> {
  try {
    const discovered = await new LogDiscovery(await realRoot(logRoot)).run();
    return {
      files: discovered.files.map(toPublic),
      warnings: discovered.warnings,
    };
  } catch (error) {
    if (error instanceof LogReadError && error.code === "log_root_unavailable")
      return { files: [], warnings: 1 };
    throw error;
  }
}

export async function findCurrentDescriptor(
  logRoot: string,
  id: string,
): Promise<{ root: RootContext; file: LogFileDescriptor }> {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(id))
    throw new LogReadError(
      404,
      "log_not_found",
      "The requested log file was not found.",
    );
  const discovered = await new LogDiscovery(await realRoot(logRoot)).run();
  const file = discovered.files.find((candidate) => candidate.id === id);
  if (!file)
    throw new LogReadError(
      404,
      "log_not_found",
      "The requested log file was not found.",
    );
  return { root: discovered.root, file };
}
