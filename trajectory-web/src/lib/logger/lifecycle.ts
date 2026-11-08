import type { BrowserLogger } from "./model.ts";

const lifecycleKey = Symbol.for("codex-trajectory-viewer.logger-lifecycle");
const errorHandlersKey = Symbol.for(
  "codex-trajectory-viewer.logger-error-handlers",
);
const lifecycleRegistry: typeof globalThis & {
  [lifecycleKey]?: boolean;
  [errorHandlersKey]?: boolean;
} = globalThis;
export function installLoggerLifecycle(browserLogger: BrowserLogger): void {
  if (!globalThis.window || lifecycleRegistry[lifecycleKey]) return;
  lifecycleRegistry[lifecycleKey] = true;
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (globalThis.document.visibilityState === "hidden")
      void browserLogger.flush({ keepalive: true });
  });
  globalThis.window.addEventListener("pagehide", () =>
    browserLogger.flushOnPageHide(),
  );
}

export function installErrorHandlers(browserLogger: BrowserLogger): void {
  if (!globalThis.window || lifecycleRegistry[errorHandlersKey]) return;
  lifecycleRegistry[errorHandlersKey] = true;
  globalThis.window.addEventListener("error", () => {
    browserLogger.log("browser_error", {
      error_type: "UnknownError",
      error_code: "window_error",
      action: "failure",
    });
  });
  globalThis.window.addEventListener("unhandledrejection", () => {
    browserLogger.log("browser_error", {
      error_type: "UnknownError",
      error_code: "unhandled_rejection",
      action: "failure",
    });
  });
}
