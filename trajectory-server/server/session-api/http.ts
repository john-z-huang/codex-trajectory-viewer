import type { IncomingMessage, ServerResponse } from "node:http";
import { RolloutReaderError } from "../rollout-reader.js";
import { SupplementRevisionError } from "../sqlite-reader.js";
import { classifySafeError } from "../logger.js";
import type { SessionApiContext } from "./context.js";
export function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

/**
 * 仅接受规范十进制写法，拒绝前导零、指数和超出安全范围的索引。
 */
export function queryInteger(
  url: URL,
  name: string,
  { minimum, fallback }: { minimum: number; fallback?: number },
): number | null | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  if (!/^(?:0|[1-9][0-9]*)$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= minimum ? value : null;
}
export function validRevision(url: URL): string | null {
  const revision = url.searchParams.get("revision");
  return revision && revision.length <= 256 ? revision : null;
}

/**
 * 把读取失败映射为可读 HTTP 状态。
 */
export function sendReadError(
  { response, logger, requestContext: context, route }: SessionApiContext,
  error: unknown,
): void {
  if (response.destroyed || response.writableEnded) return;
  if (error instanceof SupplementRevisionError) {
    logger?.emit("expected_stale_snapshot", { route }, context);
    sendJson(response, 409, { error: error.message, code: "stale_revision" });
    return;
  }
  if (error instanceof RolloutReaderError) {
    logReaderFailure({ logger, route, requestContext: context }, error);
    sendJson(response, error.status, {
      error: error.message,
      code: error.code,
    });
    return;
  }
  if (error instanceof Error && error.name === "AbortError") {
    logger?.emit("request_cancelled", { route }, context);
    return;
  }
  logger?.emit(
    "request_processing_error",
    { route, ...classifySafeError(error) },
    context,
  );
  sendJson(response, 500, { error: "Unable to read rollout" });
}

function logReaderFailure(
  {
    logger,
    route,
    requestContext,
  }: Pick<SessionApiContext, "logger" | "route" | "requestContext">,
  error: RolloutReaderError,
) {
  if (error.status === 409) {
    logger?.emit("expected_stale_snapshot", { route }, requestContext);
  } else {
    logger?.emit(
      "request_processing_error",
      { route, ...classifySafeError(error) },
      requestContext,
    );
  }
}

/**
 * 将请求断连绑定到读取取消并提供清理入口。
 */
export function readAbortContext(
  request: IncomingMessage,
  response: ServerResponse,
): {
  signal: AbortSignal;
  dispose(): void;
} {
  const controller = new AbortController();
  const onAborted = () => controller.abort();
  const onClose = () => {
    if (!response.writableEnded) controller.abort();
  };
  request.once("aborted", onAborted);
  response.once("close", onClose);
  if ((request.destroyed && !request.complete) || response.destroyed)
    controller.abort();
  return {
    signal: controller.signal,
    dispose() {
      request.off("aborted", onAborted);
      response.off("close", onClose);
    },
  };
}
