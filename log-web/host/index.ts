import { createServer, request as requestHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePort, readWebConfig } from "./config.js";

interface Options {
  root?: string;
  apiPort?: number;
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};
const PROXY_HEADERS = ["content-type", "content-length", "content-disposition", "cache-control"];

function json(response: ServerResponse, status: number, error: string, code: string): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify({ error, code }));
}

function isLocalHost(value: string | undefined): boolean {
  if (!value || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(value)) return false;
  try {
    const host = new URL("http://" + (value ?? ""));
    return ["127.0.0.1", "localhost", "[::1]"].includes(host.hostname) && !host.username && !host.password;
  } catch {
    return false;
  }
}

function proxyLogRequest(request: IncomingMessage, response: ServerResponse, url: URL, apiPort: number): void {
  let incoming: IncomingMessage | undefined;
  const upstream = requestHttp({ hostname: "127.0.0.1", port: apiPort, method: "GET", path: url.pathname + url.search }, (result) => {
    incoming = result;
    if (response.destroyed) { result.destroy(); return; }
    for (const name of PROXY_HEADERS) {
      const value = result.headers[name];
      if (value !== undefined) response.setHeader(name, value);
    }
    response.writeHead(result.statusCode ?? 502);
    result.once("error", () => response.destroy());
    result.once("aborted", () => response.destroy());
    result.pipe(response);
  });
  const cancel = () => { upstream.destroy(); incoming?.destroy(); };
  request.once("aborted", cancel);
  response.once("close", cancel);
  upstream.once("error", () => {
    if (response.destroyed) return;
    if (response.headersSent) { response.destroy(); return; }
    json(response, 502, "无法连接本机日志服务，请确认日志 Server 已启动。", "log_service_unavailable");
  });
  upstream.end();
}

async function serveStatic(url: URL, response: ServerResponse, root: string): Promise<void> {
  const dist = path.resolve(root, "dist");
  let relative: string;
  try { relative = decodeURIComponent(url.pathname === "/" ? "index.html" : url.pathname.slice(1)); }
  catch { response.writeHead(404).end(); return; }
  const target = path.resolve(dist, relative);
  if (!target.startsWith(dist + path.sep)) { response.writeHead(404).end(); return; }
  try {
    const [resolvedDist, resolvedTarget] = await Promise.all([realpath(dist), realpath(target)]);
    if (!resolvedTarget.startsWith(resolvedDist + path.sep)) { response.writeHead(404).end(); return; }
    const info = await stat(resolvedTarget);
    if (!info.isFile()) { response.writeHead(404).end(); return; }
    if (response.destroyed) return;
    response.writeHead(200, { "Content-Type": MIME[path.extname(target)] ?? "application/octet-stream", "Content-Length": info.size });
    const stream = createReadStream(resolvedTarget);
    response.once("close", () => stream.destroy());
    stream.once("error", () => response.destroy());
    stream.pipe(response);
  } catch { if (!response.destroyed) response.writeHead(404).end(); }
}

export function createLogWebServer(options: Options = {}) {
  const root = options.root ?? ROOT;
  const apiPort = parsePort(options.apiPort ?? process.env.CTV_LOG_VIEWER_PORT, "CTV_LOG_VIEWER_PORT", 4318);
  return createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (!isLocalHost(request.headers.host)) { request.resume(); json(response, 403, "仅接受本机请求", "invalid_host"); return; }
    if (request.method !== "GET") { request.resume(); response.setHeader("Allow", "GET"); json(response, 405, "日志 Web 仅支持读取", "method_not_allowed"); return; }
    request.resume();
    const requestPath = request.url ?? "/";
    if (!requestPath.startsWith("/") || requestPath.startsWith("//")) { json(response, 404, "接口不存在", "not_found"); return; }
    try {
      const url = new URL(requestPath, "http://127.0.0.1");
      if (url.pathname === "/favicon.ico") { response.writeHead(204).end(); return; }
      if (/^\/api\/logs(?:\/[^/]+(?:\/download)?)?$/.test(url.pathname)) { proxyLogRequest(request, response, url, apiPort); return; }
      if (url.pathname.startsWith("/api/")) { json(response, 404, "接口不存在", "not_found"); return; }
      await serveStatic(url, response, root);
    } catch {
      if (response.destroyed) return;
      if (response.headersSent) { response.destroy(); return; }
      json(response, 500, "日志页面读取失败", "read_error");
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { webPort, apiPort } = readWebConfig();
    const server = createLogWebServer({ apiPort });
    server.once("error", () => { console.error("日志 Web 启动失败，请检查端口配置及占用情况。"); process.exitCode = 1; });
    server.listen(webPort, "127.0.0.1", () => { console.log("日志 Web：http://127.0.0.1:" + webPort); });
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => server.close());
  } catch (error) {
    console.error(error instanceof Error ? error.message : "日志 Web 配置无效");
    process.exitCode = 1;
  }
}
