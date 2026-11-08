import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
export interface RolloutFile {
  candidate: string;
  archived: boolean;
  relativePath: string;
}
type SkipCounts = {
  missing_count: number;
  permission_count: number;
  unsafe_count: number;
  io_count: number;
};
interface DiscoveryFiles {
  files: RolloutFile[];
  dirsSkipped: number;
  skipped: SkipCounts;
}
interface DirectoryScan {
  home: string;
  archived: boolean;
  result: DiscoveryFiles;
}

export function countSkip(counts: SkipCounts, error: unknown): void {
  const code =
    error && typeof error === "object" && "code" in error
      ? error.code
      : undefined;
  if (code === "ENOENT" || code === "ENOTDIR") counts.missing_count += 1;
  else if (code === "EACCES" || code === "EPERM") counts.permission_count += 1;
  else counts.io_count += 1;
}

async function walk(current: string, scan: DirectoryScan): Promise<void> {
  let entries;
  try {
    entries = await readdir(current, { withFileTypes: true });
  } catch (error) {
    scan.result.dirsSkipped += 1;
    countSkip(scan.result.skipped, error);
    return;
  }
  for (const entry of entries) {
    const candidate = path.join(current, entry.name);
    if (entry.isDirectory()) await walk(candidate, scan);
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      scan.result.files.push({
        candidate,
        archived: scan.archived,
        relativePath: path.relative(scan.home, candidate),
      });
    }
  }
}

async function scanDirectory(base: string, scan: DirectoryScan): Promise<void> {
  try {
    if (!(await lstat(base)).isDirectory()) {
      scan.result.dirsSkipped += 1;
      scan.result.skipped.unsafe_count += 1;
      return;
    }
  } catch (error) {
    scan.result.dirsSkipped += 1;
    countSkip(scan.result.skipped, error);
    return;
  }
  await walk(base, scan);
}

export async function collectRollouts(home: string): Promise<DiscoveryFiles> {
  const result: DiscoveryFiles = {
    files: [],
    dirsSkipped: 0,
    skipped: {
      missing_count: 0,
      permission_count: 0,
      unsafe_count: 0,
      io_count: 0,
    },
  };
  for (const [directory, archived] of [
    ["sessions", false],
    ["archived_sessions", true],
  ] as const) {
    await scanDirectory(path.join(home, directory), { home, archived, result });
  }
  return result;
}
