import { constants } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import { lstat, open, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { calendarCutoff } from "./time.js";
import type { DEFAULT_LOG_LIMITS } from "./types.js";
import { isRecord } from "./values.js";

const LOG_NAME = /^(server|http|browser)-([a-f0-9]{32})-(\d+)\.jsonl$/;
type Candidate = { path: string; date: string; name: string; modified: number };

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(
      error instanceof Error &&
      "code" in error &&
      error.code === "ESRCH"
    );
  }
}

function ownedRegularFile(info: Stats): boolean {
  return (
    info.isFile() &&
    info.nlink === 1 &&
    (typeof process.getuid !== "function" || info.uid === process.getuid())
  );
}

function logEntry(entry: Dirent): boolean {
  return entry.isFile() && !entry.isSymbolicLink() && LOG_NAME.test(entry.name);
}

async function readMetadata(filePath: string): Promise<unknown> {
  const handle = await open(
    filePath,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    return JSON.parse(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
}

function ownerMatches(owner: unknown, name: string): boolean {
  if (!isRecord(owner) || owner.name !== name) return false;
  return (
    typeof owner.instanceId === "string" &&
    /^[a-f0-9]{32}$/.test(owner.instanceId) &&
    typeof owner.token === "string" &&
    /^[a-f0-9]{32}$/.test(owner.token)
  );
}

/** 在写锁内回收已关闭且可验证所有权的分段；未知文件参与总量但不被删除。 */
export class LogRetention {
  constructor(
    private readonly root: string,
    private readonly limits: typeof DEFAULT_LOG_LIMITS,
  ) {}

  private async listDayDirectories(): Promise<
    Array<{ name: string; path: string }>
  > {
    const entries = await readdir(this.root, { withFileTypes: true });
    return entries
      .filter(
        (entry) =>
          /^\d{4}-\d{2}-\d{2}$/.test(entry.name) &&
          entry.isDirectory() &&
          !entry.isSymbolicLink(),
      )
      .map((entry) => ({
        name: entry.name,
        path: path.join(this.root, entry.name),
      }));
  }

  async cleanOld(today: string): Promise<void> {
    const cutoff = calendarCutoff(
      new Date(`${today}T12:00:00`),
      this.limits.retentionDays,
    );
    for (const day of await this.listDayDirectories()) {
      const entries = await readdir(day.path, { withFileTypes: true });
      for (const entry of entries)
        if (entry.isFile() && !entry.isSymbolicLink())
          await this.removeDeadMarker(day.path, entry.name);
      if (day.name < cutoff) await this.removeExpiredLogs(day.path, entries);
    }
  }

  private async removeExpiredLogs(
    directory: string,
    entries: Dirent[],
  ): Promise<void> {
    for (const entry of entries) {
      if (!logEntry(entry)) continue;
      if (await this.closedFile(directory, entry.name))
        await this.removeLog(directory, entry.name);
    }
  }

  private async removeDeadMarker(
    directory: string,
    name: string,
  ): Promise<void> {
    const match = name.match(
      /^\.active-(server|http|browser)-([a-f0-9]{32})-(\d+)\.jsonl$/,
    );
    if (!match) return;
    const markerPath = path.join(directory, name);
    if ((await lstat(markerPath)).nlink !== 1) return;
    const marker = await readMetadata(markerPath).catch(() => null);
    if (
      !isRecord(marker) ||
      marker.name !== name.slice(".active-".length) ||
      marker.instanceId !== match[2]
    )
      return;
    const pid = marker.pid;
    if (typeof pid !== "number" || !Number.isSafeInteger(pid)) return;
    if (!processAlive(pid)) await unlink(markerPath);
  }

  private async hasOwnerMetadata(
    directory: string,
    name: string,
  ): Promise<boolean> {
    const ownerPath = path.join(directory, `.owner-${name}`);
    const info = await lstat(ownerPath).catch(() => null);
    if (
      !info ||
      !ownedRegularFile(info) ||
      info.isSymbolicLink() ||
      (info.mode & 0o777) !== 0o600
    )
      return false;
    try {
      return ownerMatches(await readMetadata(ownerPath), name);
    } catch {
      return false;
    } // 无法确认所有权时保留文件。
  }

  private async closedFile(
    directory: string,
    name: string,
  ): Promise<Stats | null> {
    const info = await lstat(path.join(directory, name));
    if (!ownedRegularFile(info)) return null;
    if (await lstat(path.join(directory, `.active-${name}`)).catch(() => null))
      return null;
    return (await this.hasOwnerMetadata(directory, name)) ? info : null;
  }

  private async removeLog(directory: string, name: string): Promise<void> {
    await unlink(path.join(directory, name));
    // 正文已删除后，缺失或无法删除的 owner 不影响空间回收结果。
    await unlink(path.join(directory, `.owner-${name}`)).catch(() => undefined);
  }

  private async closedCandidates(): Promise<Candidate[]> {
    const candidates: Candidate[] = [];
    for (const day of await this.listDayDirectories()) {
      for (const entry of await readdir(day.path, { withFileTypes: true })) {
        if (!logEntry(entry)) continue;
        const info = await this.closedFile(day.path, entry.name);
        if (info)
          candidates.push({
            path: path.join(day.path, entry.name),
            date: day.name,
            name: entry.name,
            modified: info.mtimeMs,
          });
      }
    }
    return candidates.sort(
      (left, right) =>
        left.date.localeCompare(right.date) ||
        left.modified - right.modified ||
        left.name.localeCompare(right.name),
    );
  }

  async reclaimClosedSegments(bytesNeeded: number): Promise<void> {
    if (bytesNeeded <= 0) return;
    let reclaimed = 0;
    for (const candidate of await this.closedCandidates()) {
      if (reclaimed >= bytesNeeded) break;
      reclaimed += await this.reclaimCandidate(candidate);
    }
  }

  private async reclaimCandidate(candidate: Candidate): Promise<number> {
    const directory = path.dirname(candidate.path);
    if (
      await lstat(path.join(directory, `.active-${candidate.name}`)).catch(
        () => null,
      )
    )
      return 0;
    const latest = await lstat(candidate.path).catch(() => null);
    if (!latest || !ownedRegularFile(latest)) return 0;
    await this.removeLog(directory, candidate.name);
    return latest.size;
  }

  private async regularFileBytes(
    directory: string,
    entry: Dirent,
  ): Promise<number> {
    if (!entry.isFile() || entry.isSymbolicLink()) return 0;
    const info = await lstat(path.join(directory, entry.name));
    return info.isFile() && info.nlink === 1 ? info.size : 0;
  }

  async totalBytes(): Promise<number> {
    let total = 0;
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        total += await this.regularFileBytes(this.root, entry);
        continue;
      }
      const directory = path.join(this.root, entry.name);
      for (const child of await readdir(directory, { withFileTypes: true }))
        total += await this.regularFileBytes(directory, child);
    }
    return total;
  }
}
