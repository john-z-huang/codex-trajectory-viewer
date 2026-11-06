import { McpClientError } from "../../shared/errors.js";
import { abortFailure } from "./api-errors.js";
export class RequestLimiter {
  private active = 0;
  private readonly waiting: Array<{
    resolve: (release: () => void) => void;
    reject: (error: Error) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
  }> = [];

  constructor(
    private readonly concurrent: number,
    private readonly maxQueue: number,
  ) {}

  acquire(signal: AbortSignal, timeoutMs: number): Promise<() => void> {
    if (signal.aborted) return Promise.reject(abortFailure(signal, timeoutMs));
    if (this.active < this.concurrent) {
      this.active += 1;
      return Promise.resolve(this.makeRelease());
    }
    if (this.waiting.length >= this.maxQueue) {
      return Promise.reject(
        new McpClientError(
          "server_busy",
          "Too many MCP reads are already queued.",
          "Wait for an active read to finish, then retry.",
        ),
      );
    }
    return new Promise((resolve, reject) => {
      const entry: (typeof this.waiting)[number] = { resolve, reject, signal };
      if (signal) {
        entry.onAbort = () => {
          const index = this.waiting.indexOf(entry);
          if (index >= 0) this.waiting.splice(index, 1);
          reject(abortFailure(signal, timeoutMs));
        };
        signal.addEventListener("abort", entry.onAbort, { once: true });
      }
      this.waiting.push(entry);
    });
  }

  private makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) {
        // 直接移交已占用的名额，唤醒排队请求时不再次增加 active。
        if (next.signal && next.onAbort)
          next.signal.removeEventListener("abort", next.onAbort);
        next.resolve(this.makeRelease());
      } else {
        this.active -= 1;
      }
    };
  }
}
