import type { IncomingMessage, ServerResponse } from "node:http";
import {
  discoverLogs,
  LogReadError,
  openLogDownload,
  readLogPage,
} from "../log-reader.js";
function json(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}
function localRequest(
  request: IncomingMessage,
  response: ServerResponse,
): boolean {
  let host: URL;
  try {
    host = new URL("http://" + (request.headers.host ?? ""));
  } catch {
    json(response, 403, { error: "仅接受本机请求", code: "invalid_host" });
    return false;
  }
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(host.hostname) ||
    host.username ||
    host.password
  ) {
    json(response, 403, { error: "仅接受本机请求", code: "invalid_host" });
    return false;
  }
  if (request.method !== "GET") {
    request.resume();
    response.setHeader("Allow", "GET");
    json(response, 405, {
      error: "日志服务仅支持读取",
      code: "method_not_allowed",
    });
    return false;
  }
  return true;
}
function requestSignal(
  request: IncomingMessage,
  response: ServerResponse,
): AbortSignal {
  const controller = new AbortController();
  request.once("aborted", () => controller.abort());
  response.once("close", () => controller.abort());
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  return controller.signal;
}
async function sendDownload(
  root: string,
  response: ServerResponse,
  input: { id: string; url: URL; signal: AbortSignal },
): Promise<void> {
  const { file, handle, size } = await openLogDownload(
    root,
    input.id,
    input.url.searchParams.get("revision") ?? "",
    input.signal,
  );
  if (response.destroyed) {
    await handle.close();
    return;
  }
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Content-Disposition": 'attachment; filename="' + file.name + '"',
    "Content-Length": size,
  });
  if (!size) {
    await handle.close();
    response.end();
    return;
  }
  const stream = handle.createReadStream({
    start: 0,
    end: size - 1,
    autoClose: true,
  });
  response.once("close", () => stream.destroy());
  stream.once("error", () => response.destroy());
  stream.pipe(response);
}
async function dispatch(
  root: string,
  response: ServerResponse,
  input: { url: URL; signal: AbortSignal },
): Promise<void> {
  const { url, signal } = input;
  if (url.pathname === "/api/logs") {
    json(response, 200, await discoverLogs(root));
    return;
  }
  const match = url.pathname.match(/^\/api\/logs\/([^/]+)(\/download)?$/);
  if (!match) {
    json(response, 404, { error: "接口不存在", code: "not_found" });
    return;
  }
  const id = decodeURIComponent(match[1]);
  if (match[2]) await sendDownload(root, response, { id, url, signal });
  else
    json(response, 200, await readLogPage(root, id, url.searchParams, signal));
}
function sendError(response: ServerResponse, error: unknown): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  if (error instanceof LogReadError)
    json(response, error.status, { error: error.message, code: error.code });
  else json(response, 500, { error: "日志读取失败", code: "read_error" });
}
export function createLogHandler(root: string) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const signal = requestSignal(request, response);
    try {
      if (!localRequest(request, response)) return;
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      await dispatch(root, response, { url, signal });
    } catch (error) {
      sendError(response, error);
    }
  };
}
