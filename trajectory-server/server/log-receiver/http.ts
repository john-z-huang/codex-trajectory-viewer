import type { IncomingMessage, ServerResponse } from "node:http";
export function sendJson(
  response: ServerResponse,
  status: number,
  value: unknown,
): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}
export function reject(
  request: IncomingMessage,
  response: ServerResponse,
  error: { status: number; code: string },
): void {
  request.resume();
  sendJson(response, error.status, {
    error: "Log batch rejected",
    code: error.code,
  });
}
