import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { sanitizeRecord } from "./records.js";
import { localTimestamp } from "./time.js";
import { DEFAULT_LOG_LIMITS, LOG_SCHEMA_VERSION } from "./types.js";
import type {
  AppLoggerOptions,
  LoggerContext,
  LogLevel,
  SafeLogRecord,
} from "./types.js";

const SEVERITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};
type QueueItem = {
  record: SafeLogRecord;
  serialized: string;
  bytes: number;
  resolve: (success: boolean) => void;
};

/** 实例内顺序写入；队列溢出时优先保留 warn/error。 */
export class LogQueue {
  private readonly queue: QueueItem[] = [];
  private readonly instanceId: string;
  private readonly clock: () => Date;
  private readonly now: () => number;
  private readonly maxEvents: number;
  private readonly maxBytes: number;
  private queueBytes = 0;
  private seq = 0;
  private dropped = 0;
  private activeDrain: Promise<void> | null = null;
  private closed = false;
  private closing = false;
  private healthy = true;
  private lastErrorCode: string | null = null;
  private lastStderrAt = -Infinity;

  constructor(private readonly options: AppLoggerOptions) {
    this.instanceId = options.instanceId ?? randomUUID().replaceAll("-", "");
    this.clock = options.clock ?? (() => new Date());
    this.now = options.monotonicNow ?? (() => performance.now());
    this.maxEvents =
      options.maxQueueEvents ?? DEFAULT_LOG_LIMITS.maxQueueEvents;
    this.maxBytes = options.maxQueueBytes ?? DEFAULT_LOG_LIMITS.maxQueueBytes;
  }

  enqueue(
    event: string,
    fields: Record<string, unknown> = {},
    context: LoggerContext = {},
  ): Promise<boolean> {
    if (this.closed || this.closing) return Promise.resolve(false);
    const safe = sanitizeRecord(event, fields, context);
    if (!safe) return Promise.resolve(false);
    if (SEVERITY[safe.level] < SEVERITY[this.options.minLevel ?? "info"])
      return Promise.resolve(true);
    const record: SafeLogRecord = {
      ...safe,
      schema_version: LOG_SCHEMA_VERSION,
      time: localTimestamp(this.clock()),
      instance_id: this.instanceId,
      seq: ++this.seq,
    };
    const serialized = `${JSON.stringify(record)}\n`;
    const bytes = Buffer.byteLength(serialized, "utf8");
    if (!this.reserveBudget(record.level, bytes)) return Promise.resolve(false);
    const completion = new Promise<boolean>((resolve) =>
      this.queue.push({ record, serialized, bytes, resolve }),
    );
    this.queueBytes += bytes;
    void this.drain();
    return completion;
  }

  private reserveBudget(level: LogLevel, bytes: number): boolean {
    while (
      this.queue.length >= this.maxEvents ||
      this.queueBytes + bytes > this.maxBytes
    ) {
      const low = this.queue.findIndex(
        (item) => item.record.level === "debug" || item.record.level === "info",
      );
      if (low < 0 || (level !== "warn" && level !== "error")) {
        this.markDropped("queue_full");
        return false;
      }
      const [removed] = this.queue.splice(low, 1);
      this.queueBytes -= removed.bytes;
      removed.resolve(false);
      this.markDropped("queue_full");
    }
    return true;
  }

  private markDropped(code: string): void {
    this.dropped += 1;
    this.healthy = false;
    this.lastErrorCode = code;
    this.writeStderr(code);
  }

  private writeStderr(code: string): void {
    const now = this.now();
    if (now - this.lastStderrAt < 30_000) return;
    this.lastStderrAt = now;
    try {
      const message = `[codex-trajectory-viewer] logging degraded (${code}); browsing continues`;
      if (this.options.stderr) this.options.stderr(message);
      else process.stderr.write(`${message}\n`);
    } catch {
      // 诊断流不可用时继续浏览，避免日志失败引发递归记录。
    }
  }

  private async writeItem(item: QueueItem): Promise<void> {
    try {
      await this.options.sink.write(item.record, item.serialized);
      item.resolve(true);
      if (!this.healthy && !this.closed) {
        this.healthy = true;
        this.lastErrorCode = null;
        void this.enqueue("logger_drop_summary", {
          dropped_count: this.dropped,
          queued_count: this.queue.length,
        });
      }
    } catch (error) {
      item.resolve(false);
      this.markDropped(
        error instanceof Error && error.message === "log_root_unsafe"
          ? "log_root_unsafe"
          : "log_write_failed",
      );
    }
  }

  private async writePending(): Promise<void> {
    let item = this.queue.shift();
    while (item) {
      this.queueBytes -= item.bytes;
      await this.writeItem(item);
      item = this.queue.shift();
    }
  }

  private async drain(): Promise<void> {
    if (this.activeDrain) return this.activeDrain;
    this.activeDrain = this.writePending().finally(() => {
      this.activeDrain = null;
      if (this.queue.length && !this.closed) void this.drain();
    });
    return this.activeDrain;
  }

  status() {
    return {
      healthy: this.healthy,
      queued: this.queue.length,
      dropped: this.dropped,
      lastErrorCode: this.lastErrorCode,
    };
  }

  private discardPending(): void {
    this.dropped += this.queue.length;
    for (const item of this.queue) item.resolve(false);
    this.queue.length = 0;
    this.queueBytes = 0;
  }

  async close(
    timeoutMs = this.options.closeTimeoutMs ??
      DEFAULT_LOG_LIMITS.closeTimeoutMs,
  ): Promise<void> {
    if (this.closed || this.closing) return;
    this.closing = true;
    const draining = this.drain();
    const completed = await finishWithin(draining, timeoutMs);
    this.closed = true;
    this.discardPending();
    const closeSink = async () => {
      // 接收器关闭失败不应阻断退出；正在写入的记录仍先完成再关闭。
      await finishWithin(
        Promise.resolve(this.options.sink.close?.()).catch(() => undefined),
        timeoutMs,
      );
    };
    if (completed) await closeSink();
    else void draining.finally(closeSink);
  }
}

async function finishWithin(
  work: Promise<unknown>,
  timeoutMs: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
