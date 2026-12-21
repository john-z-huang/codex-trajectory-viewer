import type { IncomingMessage, ServerResponse } from "node:http";
import {
  HistoryError,
  type CodexAppServerProtocolImplWarp,
} from "../codex-app-server-protocol-impl-warp/index.js";
import { serveStaticFile } from "../static-files.js";
import { pinLimit, type PinnedProjects } from "../pinned-projects.js";

async function savePins(request: IncomingMessage, pins: PinnedProjects) {
  const { host, origin } = request.headers;
  if (
    !host ||
    !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host) ||
    (origin && origin !== "http://" + host)
  )
    throw new HistoryError("仅允许本机同源修改配置", 403);
  if (
    request.headers["content-type"]?.split(";")[0].trim() !== "application/json"
  )
    throw new HistoryError("请使用 JSON 提交置顶项目", 415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > pinLimit) throw new HistoryError("置顶项目配置过大", 413);
    chunks.push(chunk);
  }
  return pins.save(Buffer.concat(chunks).toString("utf8"));
}

function isPinUpdate(request: IncomingMessage, url: URL) {
  return (
    request.method === "PUT" &&
    url.pathname === "/api/pinned-projects" &&
    !url.search
  );
}

function sendFailure(response: ServerResponse, error: unknown) {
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

export function createRequestHandler({
  api,
  root,
  pins,
}: {
  api: CodexAppServerProtocolImplWarp;
  root: string;
  pins: PinnedProjects;
}) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const signal = prepareResponse(response);
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const write = isPinUpdate(request, url);
      if (request.method !== "GET" && !write) {
        response.writeHead(405).end();
        return;
      }
      if (!url.pathname.startsWith("/api/"))
        return await serveStaticFile(url, response, root);
      if (request.headers["sec-fetch-site"] === "cross-site")
        throw new HistoryError("仅允许本机查看器访问", 403);
      const result = write
        ? await savePins(request, pins)
        : await route({ api, pins }, url, signal);
      if (!response.destroyed)
        response
          .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify(result));
    } catch (error) {
      sendFailure(response, error);
    }
  };
}

function searchQuery(url: URL) {
  const query = url.searchParams.get("q")?.trim();
  if (!query || url.searchParams.size !== 1 || query.includes("\0"))
    throw new HistoryError("无效的项目或会话搜索", 400);
  return query;
}

async function route(
  { api, pins }: { api: CodexAppServerProtocolImplWarp; pins: PinnedProjects },
  url: URL,
  signal: AbortSignal,
) {
  if (!url.search) {
    if (url.pathname === "/api/projects") return api.projects(signal);
    const project = /^\/api\/projects\/([\w-]+)\/sessions$/.exec(url.pathname);
    if (project) return api.projectSessions(project[1]);
    if (url.pathname === "/api/pinned-projects") return pins.read();
  }
  if (url.pathname === "/api/sessions") {
    const { pinnedProjects } = await pins.read();
    if (!url.search) return api.list({ cwd: pinnedProjects, signal });
    return api.search(searchQuery(url), pinnedProjects, signal);
  }
  const match = /^\/api\/sessions\/([\w-]+)$/.exec(url.pathname);
  if (match) return api.detail(match[1], url, signal);
  throw new HistoryError("未知的历史查询", 404);
}

function prepareResponse(response: ServerResponse) {
  const abort = new AbortController();
  response.once("close", () => abort.abort());
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  return abort.signal;
}
