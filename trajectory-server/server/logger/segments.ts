import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import type { Stats } from "node:fs";
import { lstat, open, unlink } from "node:fs/promises";
import path from "node:path";
import type { LogSource } from "./types.js";
import { isRecord } from "./values.js";

const CREATE_EXCLUSIVE =
  constants.O_CREAT |
  constants.O_EXCL |
  constants.O_WRONLY |
  (constants.O_NOFOLLOW ?? 0);
export type LogSegment = {
  date: string;
  source: LogSource;
  name: string;
  marker: string;
  size: number;
};

async function writeMetadata(filePath: string, value: object): Promise<void> {
  const handle = await open(filePath, CREATE_EXCLUSIVE, 0o600);
  try {
    await handle.writeFile(JSON.stringify(value), "utf8");
    await handle.sync();
  } finally {
    // 元数据已写入或已有原始失败时，关闭失败不覆盖该结果。
    await handle.close().catch(() => undefined);
  }
}

/** 分段注册和所有权标记只在调用者持有日志写锁时变更。 */
export class LogSegments {
  readonly entries = new Map<string, LogSegment>();
  private sequence = 0;

  constructor(
    private readonly root: string,
    private readonly instanceId: string,
  ) {}

  async open(date: string, source: LogSource): Promise<LogSegment> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const name = `${source}-${this.instanceId}-${++this.sequence}.jsonl`;
      const segment = {
        date,
        source,
        name,
        marker: `.active-${name}`,
        size: 0,
      };
      const file = await this.createFile(segment);
      if (!file) continue;
      await this.createMetadata(segment, file);
      this.entries.set(`${date}/${source}`, segment);
      return segment;
    }
    throw new Error("log_write_failed");
  }

  private async createFile(segment: LogSegment): Promise<Stats | null> {
    let file;
    try {
      file = await open(
        path.join(this.root, segment.date, segment.name),
        CREATE_EXCLUSIVE,
        0o600,
      );
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST")
        return null;
      throw error;
    }
    try {
      return await file.stat();
    } finally {
      await file.close();
    }
  }

  private async createMetadata(
    segment: LogSegment,
    fileInfo: Stats,
  ): Promise<void> {
    const directory = path.join(this.root, segment.date);
    const ownerPath = path.join(directory, `.owner-${segment.name}`);
    try {
      await writeMetadata(ownerPath, {
        instanceId: this.instanceId,
        name: segment.name,
        token: randomUUID().replaceAll("-", ""),
      });
      await writeMetadata(path.join(directory, segment.marker), {
        pid: process.pid,
        instanceId: this.instanceId,
        name: segment.name,
      });
    } catch (error) {
      const filePath = path.join(directory, segment.name);
      const current = await lstat(filePath).catch(() => null);
      if (
        current?.dev === fileInfo.dev &&
        current?.ino === fileInfo.ino &&
        current.nlink === 1
      )
        await unlink(filePath).catch(() => undefined);
      // 初始化失败时仅回收已确认属于此次创建的正文和 owner；未知 active 标记保留。
      await unlink(ownerPath).catch(() => undefined);
      throw error;
    }
  }

  async close(segment: LogSegment): Promise<void> {
    const markerPath = path.join(this.root, segment.date, segment.marker);
    const marker = await lstat(markerPath).catch(() => null);
    if (marker?.isFile() && !marker.isSymbolicLink() && marker.nlink === 1)
      await this.removeOwnMarker(markerPath, segment.name);
    this.entries.delete(`${segment.date}/${segment.source}`);
  }

  private async removeOwnMarker(
    markerPath: string,
    name: string,
  ): Promise<void> {
    try {
      const handle = await open(
        markerPath,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
      );
      let content: string;
      try {
        content = await handle.readFile("utf8");
      } finally {
        await handle.close();
      }
      const active: unknown = JSON.parse(content);
      if (
        isRecord(active) &&
        active.pid === process.pid &&
        active.instanceId === this.instanceId &&
        active.name === name
      )
        await unlink(markerPath);
    } catch {
      // 无法证明标记属于当前实例时保留，避免误回收其他进程的活动文件。
    }
  }
}
