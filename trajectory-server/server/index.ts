/**
 * 组合回环 HTTP 服务、会话 API、静态宿主与安全诊断。
 */
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";
import { handleSessionApi } from "./session-api.js";
import { handleAnalysisQuery } from "./analysis/index.js";
import { RolloutReaderError, RolloutReaderStore } from "./rollout-reader.js";
import { serveStaticFile } from "./static-files.js";
import {
  classifySafeError,
  createFileLogger,
  routeForRequest,
  type AppLogger,
} from "./logger.js";
import { handleLogHealth, handleLogIngest } from "./log-receiver.js";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "trajectory-web",
);

export { discoverSessions } from "./session-discovery.js";
export { withSQLiteSnapshot } from "./sqlite-snapshot.js";

interface AppServerOptions {
  home?: string;
  sqliteHome?: string;
  root?: string;
  logger?: AppLogger;
  mcpOnly?: boolean;
  mcpInstanceId?: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * 记录 HTTP 操作的安全关联信息与有限计数。
 */
function requestContext(
  request: IncomingMessage,
  response: ServerResponse,
  logger?: AppLogger,
  url?: URL,
) {
  if (!logger || url?.pathname.startsWith("/api/logs")) return null;
  const route = routeForRequest(
    url?.pathname ?? "/",
    url?.searchParams.get("view") ?? null,
    request.method ?? "GET",
  );
  const headerOperation = request.headers["x-operation-id"];
  const operation =
    typeof headerOperation === "string"
      ? headerOperation
      : url?.searchParams.get("operation_id");
  const operationId =
    typeof operation === "string" && UUID_RE.test(operation)
      ? operation
      : undefined;
  const requestId = randomUUID();
  const context = { request_id: requestId, operation_id: operationId };
  const startedAt = performance.now();
  let byteCount = 0;
  let terminal = false;
  /**
   * 累计响应字节数，避免记录正文。
   */
  const addBytes = (chunk: unknown) => {
    if (typeof chunk === "string") byteCount += Buffer.byteLength(chunk);
    else if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array)
      byteCount += chunk.byteLength;
  };
  const originalWrite = response.write.bind(response);
  const originalEnd = response.end.bind(response);
  const originalWriteHead = response.writeHead.bind(response);
  response.write = new Proxy(originalWrite, {
    /**
     * 代理当前响应方法并保持原始调用语义。
     */
    apply(target, receiver, args: unknown[]) {
      addBytes(args[0]);
      return Reflect.apply(target, receiver, args);
    },
  });
  response.end = new Proxy(originalEnd, {
    /**
     * 代理当前响应方法并保持原始调用语义。
     */
    apply(target, receiver, args: unknown[]) {
      if (args[0] !== undefined) addBytes(args[0]);
      return Reflect.apply(target, receiver, args);
    },
  });
  response.writeHead = new Proxy(originalWriteHead, {
    /**
     * 代理当前响应方法并保持原始调用语义。
     */
    apply(target, receiver, args: unknown[]) {
      if (!response.headersSent) {
        const serverMs = Math.max(0, Math.round(performance.now() - startedAt));
        response.setHeader("X-Request-Id", requestId);
        response.setHeader("Server-Timing", `app;dur=${serverMs}`);
      }
      return Reflect.apply(target, receiver, args);
    },
  });
  /**
   * 只记录一次 HTTP 终态，输出安全关联状态与计数。
   */
  const finish = (outcome: "sent" | "aborted" | "failed") => {
    if (terminal) return;
    terminal = true;
    const status = response.statusCode;
    const classification =
      status === 409
        ? "expected_stale"
        : status >= 500
          ? "server_error"
          : status >= 400
            ? "client_error"
            : "normal";
    const event =
      outcome === "aborted"
        ? "http_request_aborted"
        : outcome === "failed" || status >= 500
          ? "http_request_failed"
          : "http_request_terminal";
    logger.emit(
      event,
      {
        route,
        status,
        bytes: byteCount,
        duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
        outcome,
        classification,
      },
      context,
    );
  };
  response.once("finish", () => finish("sent"));
  response.once("close", () =>
    finish(response.writableFinished ? "sent" : "aborted"),
  );
  response.once("error", () => finish("failed"));
  request.once("aborted", () => finish("aborted"));
  return { context, route };
}

/**
 * 组合仅绑定本机的 API、静态资源及可选诊断依赖。
 */
export function createAppServer(options: AppServerOptions = {}) {
  const home =
    options.home ?? process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
  const sqliteHome =
    options.sqliteHome ?? process.env.CODEX_SQLITE_HOME ?? home;
  const root = options.root ?? ROOT;
  const rolloutReader = new RolloutReaderStore(home);
  const server = createServer(
    async (request: IncomingMessage, response: ServerResponse) => {
      let context: ReturnType<typeof requestContext> = null;
      try {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Cache-Control", "no-store");
        if (url.pathname === "/api/mcp/health" && request.method === "GET") {
          response
            .writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
            })
            .end(
              JSON.stringify({
                service: "codex-trajectory-server",
                protocol: 1,
                ...(options.mcpInstanceId
                  ? { instanceId: options.mcpInstanceId }
                  : {}),
              }),
            );
          return;
        }
        if (options.mcpOnly && !url.pathname.startsWith("/api/mcp/")) {
          response.writeHead(404).end();
          return;
        }
        context = requestContext(request, response, options.logger, url);
        if (url.pathname === "/api/logs/health" && request.method === "GET") {
          handleLogHealth(request, response, options.logger);
          return;
        }
        if (url.pathname === "/api/logs" && request.method === "POST") {
          await handleLogIngest(request, response, options.logger);
          return;
        }
        if (url.pathname === "/api/mcp/query" && request.method === "POST") {
          await handleAnalysisQuery({
            request,
            response,
            url,
            home,
            reader: rolloutReader,
            sqliteOptions: { codexHome: home, sqliteHome },
          });
          return;
        }
        if (request.method !== "GET") {
          response.writeHead(405).end();
          return;
        }

        const handled = await handleSessionApi({
          request,
          response,
          url,
          home,
          sqliteHome,
          reader: rolloutReader,
          logger: options.logger,
          requestContext: context?.context,
        });
        if (handled) return;
        if (url.pathname.startsWith("/api/")) {
          response.writeHead(404).end();
          return;
        }
        await serveStaticFile(url, response, root);
      } catch (error) {
        if (options.logger && context) {
          const safe = classifySafeError(error);
          if (safe.error_type === "AbortError")
            options.logger.emit(
              "request_cancelled",
              { route: context.route },
              context.context,
            );
          else
            options.logger.emit(
              "request_processing_error",
              { route: context.route, ...safe },
              context.context,
            );
        }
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
    },
  );
  return server;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const port = Number(process.env.PORT || 4317);
  const configuredLevel = process.env.CTV_LOG_LEVEL;
  const minLevel =
    configuredLevel === "debug" ||
    configuredLevel === "warn" ||
    configuredLevel === "error"
      ? configuredLevel
      : "info";
  const logger = createFileLogger({ minLevel });
  const server = createAppServer({ logger });
  let shutdownTimer: ReturnType<typeof setTimeout> | undefined;
  server.once("error", (error) => {
    const safe = classifySafeError(error);
    logger.emit("listen_failed", { ...safe, error_code: "listen_failed" });
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      console.error(
        `轨迹服务启动失败：127.0.0.1:${port} 已被占用（EADDRINUSE）。请停止原服务后重试。`,
      );
    } else {
      console.error(
        `轨迹服务启动失败：无法监听 127.0.0.1:${port}，请检查端口和权限。`,
      );
    }
    process.exitCode = 1;
    void logger.close();
  });
  server.once("close", () => {
    if (shutdownTimer) clearTimeout(shutdownTimer);
    logger.emit("server_shutdown");
    void logger.close();
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      server.close();
      shutdownTimer ??= setTimeout(() => server.closeAllConnections(), 2000);
      shutdownTimer.unref();
    });
  }
  server.listen(port, "127.0.0.1", () => {
    logger.emit("server_start");
    console.log(
      `Codex trajectory viewer listening on http://127.0.0.1:${port}`,
    );
  });
}
