/**
 * 在限定的前端产物目录内提供静态资源。
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";

/**
 * 按资源后缀选择受控响应媒体类型。
 */
function contentTypeFor(target: string): string {
  if (target.endsWith(".html")) return "text/html; charset=utf-8";
  if (target.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (target.endsWith(".css")) return "text/css; charset=utf-8";
  return "application/octet-stream";
}

/**
 * 仅从构建根目录提供安全解析后的静态文件。
 */
export async function serveStaticFile(
  url: URL,
  response: ServerResponse,
  root: string,
): Promise<void> {
  const dist = path.join(root, "dist");
  const requested =
    url.pathname === "/"
      ? "index.html"
      : decodeURIComponent(url.pathname.slice(1));
  const target = path.resolve(dist, requested);
  if (
    !target.startsWith(`${dist}${path.sep}`) &&
    target !== path.join(dist, "index.html")
  ) {
    response.writeHead(404).end();
    return;
  }
  try {
    const fileStat = await stat(target);
    if (!fileStat.isFile()) throw new Error("not a file");
    response.writeHead(200, { "Content-Type": contentTypeFor(target) });
    createReadStream(target).pipe(response);
  } catch {
    response.writeHead(404).end("Run pnpm run build to create the web app.");
  }
}
