/** 组合回环 HTTP 服务依赖并提供生产启动入口。 */
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RolloutReaderStore } from "./rollout-reader.js";
import {
  classifySafeError,
  createFileLogger,
  type AppLogger,
} from "./logger.js";
import { createRequestHandler } from "./http/app-handler.js";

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

/** 组合本机来源、读取缓存和 HTTP 请求处理器。 */
export function createAppServer(options: AppServerOptions = {}) {
  const home =
    options.home ?? process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
  const sqliteHome =
    options.sqliteHome ?? process.env.CODEX_SQLITE_HOME ?? home;
  return createServer(
    createRequestHandler({
      ...options,
      home,
      sqliteHome,
      root: options.root ?? ROOT,
      reader: new RolloutReaderStore(home),
    }),
  );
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
