/** 浏览器日志公共入口，保留单例初始化和现有调用接口。 */
import { createBrowserLogger } from "./logger/controller.ts";
import {
  installLoggerLifecycle,
  installErrorHandlers,
} from "./logger/lifecycle.ts";

export { createBrowserLogger } from "./logger/controller.ts";
export { createLogId, safeBrowserError } from "./logger/events.ts";
export type { BrowserEventName } from "./logger/policy.ts";
export type {
  BrowserLogFields,
  BrowserLogContext,
  BrowserLogger,
  BrowserLoggerOptions,
  BrowserLoggerStatus,
} from "./logger/model.ts";

export const browserLogger = createBrowserLogger({ enabled: false });

export function installBrowserLoggerLifecycle(): void {
  installLoggerLifecycle(browserLogger);
}

export function installBrowserErrorHandlers(): void {
  installErrorHandlers(browserLogger);
}

let initialized = false;
export function initializeBrowserLogger(): boolean {
  if (initialized) return false;
  if (!browserLogger.enable()) return false;
  initialized = true;
  installBrowserLoggerLifecycle();
  installBrowserErrorHandlers();
  return true;
}
