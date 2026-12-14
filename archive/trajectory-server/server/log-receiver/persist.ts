import type { ServerResponse } from "node:http";
import type { AppLogger } from "../logger.js";
import { sendJson } from "./http.js";
export async function persistBatch(
  logger: AppLogger,
  response: ServerResponse,
  events: unknown[],
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    logger.acceptBrowserBatch(events),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 2000);
    }),
  ]);
  if (timer) clearTimeout(timer);
  if (!result) {
    sendJson(response, 503, {
      accepted: 0,
      duplicate: 0,
      rejected: events.length,
      persisted: false,
      code: "log_write_failed",
    });
    return;
  }
  let status = 200;
  if (result.rejected > 0) status = logger.status().healthy ? 429 : 503;
  sendJson(response, status, { ...result, persisted: result.rejected === 0 });
}
