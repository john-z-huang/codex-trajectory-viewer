/** 日志模块的兼容入口；内部按接纳、脱敏、排队和文件管理划分职责。 */
import { createAppLogger } from "./logger/app-logger.js";
import { FileLogSink } from "./logger/file-sink.js";
import { DEFAULT_LOG_LIMITS } from "./logger/types.js";
import type { AppLogger, FileLogOptions } from "./logger/types.js";

export { createAppLogger } from "./logger/app-logger.js";
export { BROWSER_EVENT_FIELDS } from "./logger/event-schema.js";
export { validateBrowserBatch } from "./logger/browser-input.js";
export { classifySafeError } from "./logger/records.js";
export { assertLogRootSafe } from "./logger/paths.js";
export {
  routeForRequest,
  readJsonBody,
  isAllowedLogOrigin,
} from "./logger/http.js";
export { LOG_SCHEMA_VERSION, DEFAULT_LOG_LIMITS } from "./logger/types.js";
export type {
  LogSource,
  LogLevel,
  LoggerContext,
  SafeLogRecord,
  LoggerSink,
  AppLogger,
} from "./logger/types.js";

export function createFileLogger(options: FileLogOptions = {}): AppLogger {
  const limits = { ...DEFAULT_LOG_LIMITS, ...options.limits };
  const sink = new FileLogSink({ ...options, limits });
  return createAppLogger({
    sink,
    minLevel: options.minLevel,
    clock: options.clock,
    instanceId: sink.instanceId,
    maxQueueEvents: limits.maxQueueEvents,
    maxQueueBytes: limits.maxQueueBytes,
    closeTimeoutMs: limits.closeTimeoutMs,
  });
}
