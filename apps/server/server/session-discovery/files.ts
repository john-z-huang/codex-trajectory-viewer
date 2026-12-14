import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
export interface RolloutFile {
  candidate: string;
  archived: boolean;
  relativePath: string;
}
interface DirectoryScan {
  home: string;
  archived: boolean;
  files: RolloutFile[];
}

async function walk(current: string, scan: DirectoryScan): Promise<void> {
  let entries;
  try {
    entries = await readdir(current, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const candidate = path.join(current, entry.name);
    if (entry.isDirectory()) await walk(candidate, scan);
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      scan.files.push({
        candidate,
        archived: scan.archived,
        relativePath: path.relative(scan.home, candidate),
      });
    }
  }
}

async function scanDirectory(base: string, scan: DirectoryScan): Promise<void> {
  try {
    if (!(await lstat(base)).isDirectory()) return;
  } catch {
    return;
  }
  await walk(base, scan);
}

export async function collectRollouts(home: string): Promise<RolloutFile[]> {
  const files: RolloutFile[] = [];
  for (const [directory, archived] of [
    ["sessions", false],
    ["archived_sessions", true],
  ] as const) {
    await scanDirectory(path.join(home, directory), { home, archived, files });
  }
  return files;
}
