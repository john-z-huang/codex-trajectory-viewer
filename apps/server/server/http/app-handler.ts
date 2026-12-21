import type { IncomingMessage, ServerResponse } from "node:http";
import {
  HistoryError,
  type CodexAppServerProtocolImplWarp,
} from "../codex-app-server-protocol-impl-warp/index.js";
import { serveStaticFile } from "../static-files.js";

export function createRequestHandler({
  api,
  root,
}: {
  api: CodexAppServerProtocolImplWarp;
  root: string;
}) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const signal = prepareResponse(response);
    try {
      if (request.method !== "GET") {
        response.writeHead(405).end();
        return;
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (!url.pathname.startsWith("/api/"))
        return await serveStaticFile(url, response, root);
      if (request.headers["sec-fetch-site"] === "cross-site")
        throw new HistoryError("仅允许本机查看器访问", 403);
      const result = await route(api, url, signal);
      if (!response.destroyed)
        response
          .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify(result));
    } catch (error) {
      if (response.destroyed) return;
      const failure =
        error instanceof HistoryError
          ? error
          : new HistoryError("历史读取失败，请刷新。", 500);
      response
        .writeHead(failure.status, {
          "Content-Type": "application/json; charset=utf-8",
        })
        .end(JSON.stringify({ error: failure.message }));
    }
  };
}

function route(
  api: CodexAppServerProtocolImplWarp,
  url: URL,
  signal: AbortSignal,
) {
  const match = /^\/api\/sessions\/([\w-]+)$/.exec(url.pathname);

  if (url.pathname === "/api/sessions" && !url.search) return api.list();
  else if (match) return api.detail(match[1], url, signal);
  else throw new HistoryError("未知的历史查询", 404);
}

function prepareResponse(response: ServerResponse) {
  const abort = new AbortController();
  response.once("close", () => abort.abort());
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  return abort.signal;
}
