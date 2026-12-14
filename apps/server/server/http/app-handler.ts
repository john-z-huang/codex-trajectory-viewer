import type { IncomingMessage, ServerResponse } from "node:http";
import { handleSessionApi } from "../session-api.js";
import {
  RolloutReaderError,
  type RolloutReaderStore,
} from "../rollout-reader.js";
import { serveStaticFile } from "../static-files.js";
export interface AppHandlerOptions {
  home: string;
  sqliteHome: string;
  root: string;
  reader: RolloutReaderStore;
}

interface HttpRequest {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
}

async function dispatchRequest(
  context: HttpRequest,
  options: AppHandlerOptions,
) {
  const { request, response, url } = context;
  if (request.method !== "GET") {
    response.writeHead(405).end();
    return;
  }
  const handled = await handleSessionApi({
    ...context,
    home: options.home,
    sqliteHome: options.sqliteHome,
    reader: options.reader,
  });
  if (handled) return;
  if (url.pathname.startsWith("/api/")) {
    response.writeHead(404).end();
    return;
  }
  await serveStaticFile(url, response, options.root);
}

function sendRequestError(response: ServerResponse, error: unknown) {
  if (response.destroyed || response.writableEnded) return;
  if (response.headersSent) {
    response.destroy();
    return;
  }
  if (error instanceof RolloutReaderError) {
    response
      .writeHead(error.status, {
        "Content-Type": "application/json; charset=utf-8",
      })
      .end(JSON.stringify({ error: error.message, code: error.code }));
    return;
  }
  if (error instanceof Error && error.name === "AbortError") return;
  response
    .writeHead(500, { "Content-Type": "application/json; charset=utf-8" })
    .end(JSON.stringify({ error: "Internal server error" }));
}

export function createRequestHandler(options: AppHandlerOptions) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const context = { request, response, url };
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "no-store");
      await dispatchRequest(context, options);
    } catch (error) {
      sendRequestError(response, error);
    }
  };
}
