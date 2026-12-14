import type { IncomingMessage } from "node:http";
import {
  isAllowedLogOrigin,
  validateBrowserBatch,
  type AppLogger,
} from "../logger.js";
export const MAX_BATCH_BYTES = 64 * 1024;
const MAX_BATCH_EVENTS = 50;
export function requestProblem(
  request: IncomingMessage,
  logger: AppLogger | undefined,
) {
  if (!logger) return { status: 503, code: "log_write_failed" };
  if (!isAllowedLogOrigin(request))
    return { status: 403, code: "invalid_origin" };
  const type = request.headers["content-type"];
  if (
    typeof type !== "string" ||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)
  )
    return { status: 415, code: "invalid_content_type" };
  const length = request.headers["content-length"];
  if (typeof length === "string" && Number(length) > MAX_BATCH_BYTES)
    return { status: 413, code: "payload_too_large" };
  return null;
}
export function browserBatch(
  payload: unknown,
): { events: unknown[]; code?: never } | { code: string; events?: never } {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    Object.keys(payload).some((key) => key !== "events")
  )
    return { code: "invalid_event" };
  const events = "events" in payload ? payload.events : undefined;
  if (
    !Array.isArray(events) ||
    events.length === 0 ||
    events.length > MAX_BATCH_EVENTS
  )
    return { code: "too_many_events" };
  if (!validateBrowserBatch(events)) return { code: "invalid_event" };
  return { events };
}
export function bodyProblem(error: unknown) {
  if (error instanceof Error && error.message === "payload_too_large")
    return { status: 413, code: "payload_too_large" };
  return { status: 400, code: "invalid_json" };
}
