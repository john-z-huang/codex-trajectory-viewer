import { performance } from "node:perf_hooks";
import { BrowserBatchReceiver } from "./browser-batch.js";
import { LogQueue } from "./queue.js";
import { ENUMS, safeEnum } from "./values.js";
import type { AppLogger, AppLoggerOptions } from "./types.js";

/** 组合安全队列与浏览器接纳策略；来源状态只保留稳定分类。 */
export function createAppLogger(options: AppLoggerOptions): AppLogger {
  const queue = new LogQueue(options);
  const browser = new BrowserBatchReceiver(
    (event, fields, context) => queue.enqueue(event, fields, context),
    options.monotonicNow ?? (() => performance.now()),
  );
  const sourceStates = new Map<string, string>();
  return {
    emit(event, fields, context) {
      void queue.enqueue(event, fields, context);
    },
    acceptBrowserBatch: (events) => browser.accept(events),
    sourceState(database, state, code) {
      if (!ENUMS.database.includes(database)) return;
      const normalizedCode =
        safeEnum("error_code", code) ?? "sqlite_unavailable";
      const key = `${database}:${state}:${normalizedCode}`;
      const previous = sourceStates.get(database);
      if (previous === key) return;
      sourceStates.set(database, key);
      const actualState =
        state === "available" && previous ? "recovered" : state;
      const event =
        actualState === "degraded" || actualState === "error"
          ? "sqlite_source_warning"
          : "sqlite_source_state";
      void queue.enqueue(event, {
        database,
        state: actualState,
        error_code:
          actualState === "available" || actualState === "recovered"
            ? undefined
            : normalizedCode,
      });
    },
    status: () => queue.status(),
    close: (timeoutMs) => queue.close(timeoutMs),
  };
}
