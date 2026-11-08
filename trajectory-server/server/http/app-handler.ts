import type { IncomingMessage, ServerResponse } from "node:http";
import { handleSessionApi } from "../session-api.js";
import { handleAnalysisQuery } from "../analysis/index.js";
import {
  RolloutReaderError,
  type RolloutReaderStore,
} from "../rollout-reader.js";
import { serveStaticFile } from "../static-files.js";
import { classifySafeError, type AppLogger } from "../logger.js";
import { handleLogHealth, handleLogIngest } from "../log-receiver.js";
import {
  observeRequest,
  type RequestObservation,
} from "./request-observation.js";

export interface AppHandlerOptions {
  home: string;
  sqliteHome: string;
  root: string;
  reader: RolloutReaderStore;
  logger?: AppLogger;
  mcpOnly?: boolean;
  mcpInstanceId?: string;
}

interface HttpRequest {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
}

function handleHostBoundary(
  { request, response, url }: HttpRequest,
  options: AppHandlerOptions,
) {
  if (url.pathname === "/api/mcp/health" && request.method === "GET") {
    response
      .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
      .end(
        JSON.stringify({
          service: "codex-trajectory-server",
          protocol: 1,
          ...(options.mcpInstanceId
            ? { instanceId: options.mcpInstanceId }
            : {}),
        }),
      );
    return true;
  }
  if (options.mcpOnly && !url.pathname.startsWith("/api/mcp/")) {
    response.writeHead(404).end();
    return true;
  }
  return false;
}

async function handleServiceRoute(
  context: HttpRequest,
  options: AppHandlerOptions,
) {
  const { request, response, url } = context;
  if (url.pathname === "/api/logs/health" && request.method === "GET") {
    handleLogHealth(request, response, options.logger);
    return true;
  }
  if (url.pathname === "/api/logs" && request.method === "POST") {
    await handleLogIngest(request, response, options.logger);
    return true;
  }
  if (url.pathname === "/api/mcp/query" && request.method === "POST") {
    await handleAnalysisQuery({
      ...context,
      home: options.home,
      reader: options.reader,
      sqliteOptions: {
        codexHome: options.home,
        sqliteHome: options.sqliteHome,
      },
    });
    return true;
  }
  return false;
}

async function dispatchRequest(
  context: HttpRequest,
  options: AppHandlerOptions,
  observation: RequestObservation | null,
) {
  const { request, response, url } = context;
  if (await handleServiceRoute(context, options)) return;
  if (request.method !== "GET") {
    response.writeHead(405).end();
    return;
  }
  const handled = await handleSessionApi({
    ...context,
    home: options.home,
    sqliteHome: options.sqliteHome,
    reader: options.reader,
    logger: options.logger,
    requestContext: observation?.context,
  });
  if (handled) return;
  if (url.pathname.startsWith("/api/")) {
    response.writeHead(404).end();
    return;
  }
  await serveStaticFile(url, response, options.root);
}

function logRequestError(
  error: unknown,
  logger: AppLogger,
  observation: RequestObservation,
) {
  const safe = classifySafeError(error);
  if (safe.error_type === "AbortError") {
    logger.emit(
      "request_cancelled",
      { route: observation.route },
      observation.context,
    );
  } else {
    logger.emit(
      "request_processing_error",
      { route: observation.route, ...safe },
      observation.context,
    );
  }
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
    let observation: RequestObservation | null = null;
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const context = { request, response, url };
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "no-store");
      // 健康探测和 MCP 宿主隔离必须早于日志观测及任何来源读取。
      if (handleHostBoundary(context, options)) return;
      observation = observeRequest(context, options.logger);
      await dispatchRequest(context, options, observation);
    } catch (error) {
      if (options.logger && observation)
        logRequestError(error, options.logger, observation);
      sendRequestError(response, error);
    }
  };
}
