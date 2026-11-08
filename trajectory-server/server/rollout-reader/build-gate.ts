import { MAX_BUILD_CONCURRENCY, MAX_BUILD_WAITERS } from "./limits.js";
import { abortError, throwIfAborted, RolloutReaderError } from "./errors.js";

export interface BuildWaiter {
  resolve(): void;
  reject(error: Error): void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * 限制索引构建并发和排队数量。
 */
export class IndexBuildGate {
  private active = 0;
  private readonly waiters: BuildWaiter[] = [];
  private observedMax = 0;

  /**
   * 读取当前占用的索引构建名额。
   */
  get activeCount(): number {
    return this.active;
  }
  /**
   * 读取等待索引构建的请求数量。
   */
  get queuedCount(): number {
    return this.waiters.length;
  }
  /**
   * 读取已观察到的最大索引构建并发数。
   */
  get maxObserved(): number {
    return this.observedMax;
  }

  /**
   * 在并发与等待预算内执行索引构建。
   */
  async run<T>(
    signal: AbortSignal | undefined,
    work: () => Promise<T>,
  ): Promise<T> {
    await this.acquire(signal);
    try {
      throwIfAborted(signal);
      return await work();
    } finally {
      this.release();
    }
  }

  /**
   * 申请受限构建名额，支持取消排队。
   */
  private acquire(signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    if (this.active < MAX_BUILD_CONCURRENCY) {
      this.active += 1;
      this.observedMax = Math.max(this.observedMax, this.active);
      return Promise.resolve();
    }
    if (this.waiters.length >= MAX_BUILD_WAITERS) {
      throw new RolloutReaderError(
        503,
        "index_busy",
        "会话索引正在繁忙，请稍后重试。",
      );
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: BuildWaiter = { resolve, reject, signal };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(abortError());
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  /**
   * 释放当前构建名额并唤醒合法等待者。
   */
  private release(): void {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      if (waiter.onAbort)
        waiter.signal?.removeEventListener("abort", waiter.onAbort);
      if (waiter.signal?.aborted) {
        waiter.reject(abortError());
        continue;
      }
      waiter.resolve();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }
}
