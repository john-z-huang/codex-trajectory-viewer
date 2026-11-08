/** 浏览器日志接收入口，依次验证请求、信封和事件，再等待持久化确认。 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, type AppLogger } from "./logger.js";
import { sendJson, reject } from "./log-receiver/http.js";
import {
  requestProblem,
  browserBatch,
  bodyProblem,
  MAX_BATCH_BYTES,
} from "./log-receiver/validation.js";
import { persistBatch } from "./log-receiver/persist.js";
export async function handleLogIngest(
  request: IncomingMessage,
  response: ServerResponse,
  logger: AppLogger | undefined,
): Promise<boolean> {
  if (request.url?.split("?", 1)[0] !== "/api/logs") return false;
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed" });
    return true;
  }
  const problem = requestProblem(request, logger);
  if (problem) {
    reject(request, response, problem);
    return true;
  }
  // preflight 已拒绝缺失 logger；保持显式收窄，避免依赖不透明断言。
  if (!logger) return true;
  await ingestBatch(request, response, logger);
  return true;
}
async function ingestBatch(
  request: IncomingMessage,
  response: ServerResponse,
  logger: AppLogger,
): Promise<void> {
  let payload: unknown;
  try {
    payload = await readJsonBody(request, MAX_BATCH_BYTES);
  } catch (error) {
    reject(request, response, bodyProblem(error));
    return;
  }
  const batch = browserBatch(payload);
  if (!batch.events) {
    sendJson(response, 400, { error: "Log batch rejected", code: batch.code });
    return;
  }
  await persistBatch(logger, response, batch.events);
}

export function handleLogHealth(
  request: IncomingMessage,
  response: ServerResponse,
  logger?: AppLogger,
): boolean {
  if (
    request.method !== "GET" ||
    request.url?.split("?", 1)[0] !== "/api/logs/health"
  )
    return false;
  sendJson(response, 200, { logging: healthStatus(logger) });
  return true;
}

function healthStatus(logger: AppLogger | undefined) {
  if (!logger)
    return {
      enabled: false,
      healthy: false,
      queued: 0,
      dropped: 0,
      last_error_code: null,
    };
  const status = logger.status();
  return {
    healthy: status?.healthy ?? false,
    queued: status?.queued ?? 0,
    dropped: status?.dropped ?? 0,
    last_error_code: status?.lastErrorCode ?? null,
  };
}
