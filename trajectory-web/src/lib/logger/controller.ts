import type { BrowserEventName } from "./policy.ts";
import type {
  BrowserLogContext,
  BrowserLogFields,
  BrowserLogger,
  BrowserLoggerOptions,
  BrowserLoggerStatus,
  LogBatch,
  TimerHandle,
} from "./model.ts";
import { createLogEvent, createLogId, isBrowserEventName } from "./events.ts";
import { BrowserLogQueue } from "./queue.ts";
import {
  BrowserLogTransport,
  loggerRuntime,
  type LoggerRuntime,
} from "./transport.ts";

const FLUSH_AFTER_EVENTS = 20;
const FLUSH_AFTER_MS = 2000;

class BrowserLogController {
  readonly clientId = createLogId();
  private readonly queue = new BrowserLogQueue();
  private readonly transport: BrowserLogTransport;
  private sequence = 0;
  private timer: TimerHandle | null = null;
  private inFlight: Promise<boolean> | null = null;
  private disposed = false;
  private enabled: boolean;

  constructor(private readonly runtime: LoggerRuntime) {
    this.enabled = runtime.enabled;
    this.transport = new BrowserLogTransport(runtime);
  }

  log(
    eventName: BrowserEventName,
    fields: BrowserLogFields = {},
    context: BrowserLogContext = {},
  ): boolean {
    if (this.disposed || !this.enabled || !isBrowserEventName(eventName))
      return false;
    const event = createLogEvent(
      eventName,
      { fields, context },
      {
        client_id: this.clientId,
        client_time: this.runtime.clock().toISOString(),
        client_seq: ++this.sequence,
      },
    );
    if (!this.queue.enqueue(event)) return false;
    this.scheduleFlush();
    return true;
  }

  private scheduleFlush(): void {
    if (this.disposed || !this.enabled || !this.queue.length || this.inFlight)
      return;
    if (this.queue.length >= FLUSH_AFTER_EVENTS) {
      void this.flush();
      return;
    }
    if (this.timer !== null) return;
    this.timer = this.runtime.setTimer(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_AFTER_MS);
  }

  private clearFlushTimer(): void {
    if (this.timer === null) return;
    this.runtime.clearTimer(this.timer);
    this.timer = null;
  }

  private async deliver(batch: LogBatch, keepalive: boolean): Promise<boolean> {
    const result = await this.transport.send(batch, keepalive);
    if (result === "persisted") this.queue.remove(batch.events);
    if (result === "discarded") this.queue.discard(batch.events);
    return result === "persisted";
  }

  flush({ keepalive = false } = {}): Promise<boolean> {
    this.clearFlushTimer();
    if (this.disposed || !this.enabled) return Promise.resolve(false);
    if (this.inFlight) return this.inFlight;
    const batch = this.queue.batch();
    if (!batch.events.length) return Promise.resolve(true);
    this.inFlight = this.deliver(batch, keepalive).finally(() => {
      this.inFlight = null;
      if (!this.disposed) this.scheduleFlush();
    });
    return this.inFlight;
  }

  flushOnPageHide(): boolean {
    if (this.disposed || !this.enabled || !this.queue.length || this.inFlight)
      return false;
    this.clearFlushTimer();
    const batch = this.queue.batch();
    if (!batch.events.length) return false;
    const queued = this.transport.beacon(batch);
    if (queued) this.queue.remove(batch.events);
    else void this.flush({ keepalive: true });
    return queued;
  }

  close(): Promise<boolean> {
    if (this.disposed) return this.inFlight ?? Promise.resolve(false);
    this.disposed = true;
    this.clearFlushTimer();
    this.transport.close();
    this.queue.clear();
    return this.inFlight ?? Promise.resolve(false);
  }

  enable(): boolean {
    if (this.disposed) return false;
    this.enabled = true;
    return true;
  }

  status(): BrowserLoggerStatus {
    return {
      ...this.queue.status(),
      inFlight: Boolean(this.inFlight),
      enabled: this.enabled,
      disposed: this.disposed,
    };
  }
}

export function createBrowserLogger(
  options: BrowserLoggerOptions = {},
): BrowserLogger {
  const controller = new BrowserLogController(loggerRuntime(options));
  // 保留原闭包 API 的独立调用语义，调用方无需绑定 this。
  return {
    log: (eventName, fields, context) =>
      controller.log(eventName, fields, context),
    flush: (options) => controller.flush(options),
    flushOnPageHide: () => controller.flushOnPageHide(),
    close: () => controller.close(),
    enable: () => controller.enable(),
    status: () => controller.status(),
    clientId: controller.clientId,
  };
}
