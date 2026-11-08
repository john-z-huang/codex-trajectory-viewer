import { property } from "../json-fields.ts";
import type {
  AcknowledgementResponse,
  BrowserLoggerOptions,
  LogBatch,
  TimerHandle,
} from "./model.ts";

export type LoggerRuntime = Required<BrowserLoggerOptions>;
type DeliveryResult = "persisted" | "discarded" | "cancelled";
type AttemptResult = "persisted" | "rejected" | "retry";
interface ActiveAttempt {
  controller: AbortController;
  reject(reason: unknown): void;
  timeoutTimer: TimerHandle | null;
}

export function loggerRuntime({
  fetchImpl = (...args) => globalThis.fetch(...args),
  sendBeacon = (url, body) =>
    globalThis.navigator?.sendBeacon?.(url, body) ?? false,
  clock = () => new Date(),
  setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimer = (timer) => globalThis.clearTimeout(timer),
  AbortControllerImpl = globalThis.AbortController,
  requestTimeoutMs = 2000,
  enabled = true,
}: BrowserLoggerOptions): LoggerRuntime {
  return {
    fetchImpl,
    sendBeacon,
    clock,
    setTimer,
    clearTimer,
    AbortControllerImpl,
    requestTimeoutMs,
    enabled,
  };
}

function classifyAcknowledgement(
  response: AcknowledgementResponse,
  acknowledgement: unknown,
): AttemptResult {
  if (response.ok && property(acknowledgement, "persisted") === true)
    return "persisted";
  if (
    !response.ok &&
    response.status < 500 &&
    response.status !== 429 &&
    response.status !== 408
  )
    return "rejected";
  return "retry";
}

export class BrowserLogTransport {
  private disposed = false;
  private activeAttempt: ActiveAttempt | null = null;
  private readonly retryDelays = new Map<TimerHandle, () => void>();

  constructor(private readonly runtime: LoggerRuntime) {}

  async send(batch: LogBatch, keepalive: boolean): Promise<DeliveryResult> {
    if (!batch.events.length) return "persisted";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (this.disposed) return "cancelled";
      const result = await this.sendAttempt(batch, keepalive);
      if (this.disposed) return "cancelled";
      if (result === "persisted") return "persisted";
      if (result === "rejected") return "discarded";
      if (attempt < 2 && !(await this.retryDelay(200 * (attempt + 1))))
        return "cancelled";
    }
    return this.disposed ? "cancelled" : "discarded";
  }

  private retryDelay(delayMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.disposed) return resolve(false);
      const timerId = this.runtime.setTimer(() => {
        this.retryDelays.delete(timerId);
        resolve(true);
      }, delayMs);
      this.retryDelays.set(timerId, () => resolve(false));
    });
  }

  private async request(
    batch: LogBatch,
    keepalive: boolean,
    signal: AbortSignal,
  ) {
    const response = await this.runtime.fetchImpl("/api/logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: batch.body,
      keepalive,
      signal,
    });
    let acknowledgement: unknown = null;
    try {
      acknowledgement = await response.json();
    } catch {
      // HTTP 成功但缺少持久化确认时仍需重试，不能提前移除队列事件。
    }
    return classifyAcknowledgement(response, acknowledgement);
  }

  private async sendAttempt(
    batch: LogBatch,
    keepalive: boolean,
  ): Promise<AttemptResult> {
    const controller = new this.runtime.AbortControllerImpl();
    // Promise executor 同步执行，登记 activeAttempt 前已取得 reject。
    let rejectAttempt!: (reason: unknown) => void;
    const stopped = new Promise<never>((_, reject) => {
      rejectAttempt = reject;
    });
    const attempt: ActiveAttempt = {
      controller,
      reject: rejectAttempt,
      timeoutTimer: null,
    };
    this.activeAttempt = attempt;
    const request = Promise.resolve().then(() =>
      this.request(batch, keepalive, controller.signal),
    );
    const timedOut = this.timeoutFor(attempt);
    try {
      return await Promise.race([request, stopped, timedOut]);
    } catch {
      return "retry";
    } finally {
      if (attempt.timeoutTimer !== null)
        this.runtime.clearTimer(attempt.timeoutTimer);
      if (this.activeAttempt === attempt) this.activeAttempt = null;
    }
  }

  private timeoutFor(attempt: ActiveAttempt): Promise<never> {
    return new Promise((_, reject) => {
      attempt.timeoutTimer = this.runtime.setTimer(() => {
        attempt.controller.abort();
        reject(new Error("request_timeout"));
      }, this.runtime.requestTimeoutMs);
    });
  }

  beacon(batch: LogBatch): boolean {
    const blob = new Blob([batch.body], { type: "application/json" });
    try {
      return Boolean(this.runtime.sendBeacon("/api/logs", blob));
    } catch {
      // 页面卸载时 Beacon 失败，交由控制层尝试 keepalive fetch。
      return false;
    }
  }

  close(): void {
    this.disposed = true;
    for (const [timerId, cancel] of this.retryDelays) {
      this.runtime.clearTimer(timerId);
      cancel();
    }
    this.retryDelays.clear();
    if (!this.activeAttempt) return;
    this.activeAttempt.controller.abort();
    this.activeAttempt.reject(new Error("logger_disposed"));
    if (this.activeAttempt.timeoutTimer !== null)
      this.runtime.clearTimer(this.activeAttempt.timeoutTimer);
    this.activeAttempt = null;
  }
}
