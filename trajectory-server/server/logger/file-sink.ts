import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import type { Stats } from "node:fs";
import { chmod, lstat, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { withLogWriteLock } from "../log-lock.js";
import { assertLogRootSafe, fileLogPaths } from "./paths.js";
import { LogRetention } from "./retention.js";
import { LogSegments } from "./segments.js";
import type { LogSegment } from "./segments.js";
import { localDate } from "./time.js";
import { DEFAULT_LOG_LIMITS } from "./types.js";
import type {
  FileLogOptions,
  LoggerSink,
  LogSource,
  SafeLogRecord,
} from "./types.js";

function privateFile(info: Stats): boolean {
  return (
    info.isFile() &&
    !info.isSymbolicLink() &&
    info.nlink === 1 &&
    (info.mode & 0o777) === 0o600
  );
}

function ownedFile(info: Stats): boolean {
  return (
    privateFile(info) &&
    (typeof process.getuid !== "function" || info.uid === process.getuid())
  );
}

/** 文件写入、轮转与回收共享同一跨进程锁，验证源目录后才创建输出。 */
export class FileLogSink implements LoggerSink {
  readonly root: string;
  readonly instanceId: string;
  private readonly home: string;
  private readonly sqliteHome: string;
  private readonly limits: typeof DEFAULT_LOG_LIMITS;
  private readonly segments: LogSegments;
  private readonly retention: LogRetention;
  private closed = false;

  constructor(private readonly options: FileLogOptions = {}) {
    const paths = fileLogPaths(options);
    this.root = paths.root;
    this.home = paths.home;
    this.sqliteHome = paths.sqliteHome;
    this.instanceId = options.instanceId ?? randomUUID().replaceAll("-", "");
    this.limits = { ...DEFAULT_LOG_LIMITS, ...options.limits };
    this.segments = new LogSegments(this.root, this.instanceId);
    this.retention = new LogRetention(this.root, this.limits);
  }

  async write(record: SafeLogRecord, serialized: string): Promise<void> {
    if (this.closed) throw new Error("log_write_failed");
    await assertLogRootSafe(this.root, this.home, this.sqliteHome);
    const date = localDate(new Date(record.time));
    const lineBytes = Buffer.byteLength(serialized, "utf8");
    if (lineBytes > this.limits.maxFileBytes)
      throw new Error("log_write_failed");
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await this.ensurePrivateDirectory(this.root);
    await this.withLock(async () => {
      await this.prepareDay(date);
      const segment = await this.selectSegment(date, record.source, lineBytes);
      await this.reserveDiskSpace(lineBytes);
      await this.append(segment, serialized);
    });
  }

  private async prepareDay(date: string): Promise<void> {
    for (const segment of [...this.segments.entries.values()])
      if (segment.date !== date) await this.segments.close(segment);
    await this.retention.cleanOld(date);
    const dayDir = path.join(this.root, date);
    await mkdir(dayDir, { mode: 0o700 }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      },
    );
    await this.ensurePrivateDirectory(dayDir);
  }

  private async reusable(
    segment: LogSegment,
    lineBytes: number,
  ): Promise<boolean> {
    try {
      const dayDir = path.join(this.root, segment.date);
      const info = await lstat(path.join(dayDir, segment.name));
      const markerInfo = await lstat(path.join(dayDir, segment.marker));
      return (
        privateFile(info) &&
        privateFile(markerInfo) &&
        segment.size + lineBytes <= this.limits.maxFileBytes
      );
    } catch {
      // 文件消失或无法验证时轮转；追加前仍独立验证新分段。
      return false;
    }
  }

  private async selectSegment(
    date: string,
    source: LogSource,
    lineBytes: number,
  ): Promise<LogSegment> {
    const current = this.segments.entries.get(`${date}/${source}`);
    if (current && (await this.reusable(current, lineBytes))) return current;
    if (current) await this.segments.close(current);
    return this.segments.open(date, source);
  }

  private async reserveDiskSpace(lineBytes: number): Promise<void> {
    const total = await this.retention.totalBytes();
    if (total + lineBytes <= this.limits.maxTotalBytes) return;
    await this.retention.reclaimClosedSegments(
      total + lineBytes - this.limits.maxTotalBytes,
    );
    if (
      (await this.retention.totalBytes()) + lineBytes >
      this.limits.maxTotalBytes
    )
      throw new Error("log_write_failed");
  }

  private async append(segment: LogSegment, serialized: string): Promise<void> {
    const filePath = path.join(this.root, segment.date, segment.name);
    const before = await lstat(filePath);
    if (!ownedFile(before)) throw new Error("log_root_unsafe");
    const handle = await open(
      filePath,
      constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const current = await handle.stat();
      if (
        current.dev !== before.dev ||
        current.ino !== before.ino ||
        current.nlink !== 1
      )
        throw new Error("log_root_unsafe");
      await handle.writeFile(serialized, "utf8");
      await handle.sync();
      segment.size += Buffer.byteLength(serialized, "utf8");
    } finally {
      await handle.close();
    }
  }

  private async ensurePrivateDirectory(directory: string): Promise<void> {
    const info = await lstat(directory);
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      (typeof process.getuid === "function" && info.uid !== process.getuid())
    )
      throw new Error("log_root_unsafe");
    if ((info.mode & 0o777) !== 0o700) await chmod(directory, 0o700);
  }

  private async withLock<T>(work: () => Promise<T>): Promise<T> {
    await assertLogRootSafe(this.root, this.home, this.sqliteHome);
    await this.ensurePrivateDirectory(this.root);
    return withLogWriteLock(this.root, this.options.lockWaitMs ?? 5000, work);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.segments.entries.size === 0) return;
    // 关闭是尽力收尾；保留无法验证的标记，后续清理不得据此删除活动日志。
    await this.withLock(async () => {
      for (const segment of [...this.segments.entries.values()])
        await this.segments.close(segment).catch(() => undefined);
    }).catch(() => undefined);
  }
}
