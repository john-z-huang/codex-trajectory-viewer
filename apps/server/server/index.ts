/** 组合回环 HTTP 服务依赖并提供生产启动入口。 */
import { HistoryCompat } from "./codex-app-server-history-compat/index.js";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CodexClient,
  CodexAppServerProtocolImplWarp,
  type Queries,
} from "./codex-app-server-protocol-impl-warp/index.js";
import { createRequestHandler } from "./http/app-handler.js";
import { PinnedProjects } from "./pinned-projects.js";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "web",
);

export { discoverSessions } from "./codex-app-server-protocol-impl-warp/index.js";

interface AppServerOptions {
  configDir?: string;
  home?: string;
  sqliteHome?: string;
  root?: string;
  client?: Queries;
  historyCompat?: boolean;
  binary?: string;
}
function locations(options: AppServerOptions) {
  const home =
    options.home ?? process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
  const sqliteHome =
    options.sqliteHome ??
    (options.home ? home : (process.env.CODEX_SQLITE_HOME ?? home));
  return { home, sqliteHome };
}
function connect(options: AppServerOptions) {
  const { home, sqliteHome } = locations(options);
  const enabled =
    options.historyCompat ?? process.env.VIEWER_HISTORY_COMPAT !== "0";
  const compat =
    enabled && (!options.client || options.home)
      ? new HistoryCompat({ home, sqliteHome })
      : undefined;
  const owned = options.client
    ? undefined
    : new CodexClient({
        home,
        sqliteHome,
        binary: options.binary ?? process.env.CODEX_BIN,
      });
  return { owned, compat };
}
export function createAppServer(options: AppServerOptions = {}) {
  const { owned, compat } = connect(options);
  const client = options.client ?? owned;
  if (!client) throw new Error("缺少服务客户端");
  const server = createServer(
    createRequestHandler({
      root: options.root ?? ROOT,
      pins: new PinnedProjects(options.configDir),
      api: new CodexAppServerProtocolImplWarp(client, compat),
    }),
  );
  const close = server.close.bind(server);
  server.close = (callback) => {
    const stopped = owned?.close();
    return close((error) => {
      void Promise.resolve(stopped).then(() => callback?.(error));
    });
  };
  return server;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const port = Number(process.env.PORT || 4317);
  const server = createAppServer();
  let shutdownTimer: ReturnType<typeof setTimeout> | undefined;
  server.once("error", (error) => {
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
  });
  server.once("close", () => {
    if (shutdownTimer) clearTimeout(shutdownTimer);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      server.close();
      shutdownTimer ??= setTimeout(() => server.closeAllConnections(), 2000);
      shutdownTimer.unref();
    });
  }
  server.listen(port, "127.0.0.1", () => {
    console.log(
      `Codex trajectory viewer listening on http://127.0.0.1:${port}`,
    );
  });
}
