import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import viteConfig from "../../../trajectory-web/vite.config.js";
import {
  PROJECT_ROOT,
  SERVER_ROOT,
  WEB_ROOT,
  throwIfAborted,
} from "./workspace.js";
import { TARGET_SESSION_TITLE } from "./fixtures.js";

const webRequire = createRequire(path.join(WEB_ROOT, "package.json"));

async function listen(server) {
  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Could not determine the isolated API port");
  return address.port;
}

export async function startTargetServices(context) {
  if (context.target === "logs") return startLogTarget(context);
  return startMainTarget(context);
}

async function startLogTarget({ lifecycle, fixtures, signal }) {
  const { createLogServer } = await import(
    pathToFileURL(path.join(PROJECT_ROOT, "log-server/server-dist/index.js"))
      .href
  );
  const { createLogWebServer } = await import(
    pathToFileURL(path.join(PROJECT_ROOT, "log-web/host-dist/index.js")).href
  );
  throwIfAborted(signal);
  lifecycle.apiServer = createLogServer({ logRoot: fixtures.logRoot });
  const apiPort = await listen(lifecycle.apiServer);
  throwIfAborted(signal);
  lifecycle.logWebServer = createLogWebServer({
    root: path.join(PROJECT_ROOT, "log-web"),
    apiPort,
  });
  const webPort = await listen(lifecycle.logWebServer);
  throwIfAborted(signal);
  const url = "http://127.0.0.1:" + webPort;
  const timeout = AbortSignal.timeout(3000);
  const response = await fetch(url + "/api/logs", {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok || (await response.json()).files.length !== 1)
    throw new Error(
      "Synthetic production log proxy did not discover its fixture",
    );
  throwIfAborted(signal);
  return url;
}

async function startMainTarget(context) {
  const { lifecycle, fixtures, signal } = context;
  const { createAppServer } = await import(
    pathToFileURL(path.join(SERVER_ROOT, "server-dist/index.js")).href
  );
  const { createAppLogger } = await import(
    pathToFileURL(path.join(SERVER_ROOT, "server-dist/logger.js")).href
  );
  throwIfAborted(signal);
  lifecycle.logger = createAppLogger({
    sink: { async write() {}, async close() {} },
  });
  lifecycle.apiServer = createAppServer({
    home: fixtures.home,
    sqliteHome: fixtures.sqliteHome,
    root: WEB_ROOT,
    logger: lifecycle.logger,
  });
  const apiPort = await listen(lifecycle.apiServer);
  throwIfAborted(signal);
  const url = await startVite(context, apiPort);
  await verifyMainSessions(url, context);
  return url;
}

function removeViteSignalHandlers(existing) {
  for (const listener of process.listeners("SIGTERM")) {
    if (!existing.has(listener)) process.off("SIGTERM", listener);
  }
}

function harnessPlugin(lifecycle, signalListeners) {
  return {
    name: "browser-smoke-favicon",
    configureServer(server) {
      // 在 Vite 后续初始化可能失败前登记资源，且只移除本次新增的信号监听。
      lifecycle.viteServer = server;
      removeViteSignalHandlers(signalListeners);
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?")[0] === "/favicon.ico") {
          response.writeHead(204).end();
          return;
        }
        next();
      });
    },
  };
}

function viteOptions(context, apiPort, signalListeners) {
  const configuredProxy = viteConfig.server.proxy["/api"];
  if (!configuredProxy)
    throw new Error("The application must configure its /api proxy");
  const target = "http://127.0.0.1:" + apiPort;
  const apiProxy =
    typeof configuredProxy === "string"
      ? target
      : { ...configuredProxy, target };
  return {
    root: WEB_ROOT,
    configFile: path.join(WEB_ROOT, "vite.config.js"),
    plugins: [harnessPlugin(context.lifecycle, signalListeners)],
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: true,
      hmr: false,
      proxy: { "/api": apiProxy },
    },
    logLevel: "warn",
  };
}

async function startVite(context, apiPort) {
  const { createServer } = await import(
    pathToFileURL(webRequire.resolve("vite")).href
  );
  const signalListeners = new Set(process.listeners("SIGTERM"));
  context.lifecycle.viteServer = await createServer(
    viteOptions(context, apiPort, signalListeners),
  );
  // 保留返回后的兜底，覆盖 Vite 在 configureServer 后新增的监听。
  removeViteSignalHandlers(signalListeners);
  throwIfAborted(context.signal);
  await context.lifecycle.viteServer.listen();
  throwIfAborted(context.signal);
  const address = context.lifecycle.viteServer.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Could not determine the isolated Vite port");
  return "http://127.0.0.1:" + address.port;
}

async function verifyMainSessions(url, { fixtures, signal }) {
  const response = await fetch(url + "/api/sessions", {
    cache: "no-store",
    signal,
  });
  if (!response.ok)
    throw new Error("Synthetic session API returned HTTP " + response.status);
  const payload = await response.json();
  throwIfAborted(signal);
  const sessions = Array.isArray(payload) ? payload : payload.sessions;
  if (
    !Array.isArray(sessions) ||
    sessions.length !== fixtures.sessions.length
  ) {
    throw new Error(
      "Synthetic session API returned " +
        (sessions?.length ?? "no") +
        " sessions; expected " +
        fixtures.sessions.length,
    );
  }
  const titles = sessions.map(
    (session) =>
      session.name ??
      session.title ??
      session.initial_user_message ??
      session.preview,
  );
  if (!titles.some((title) => String(title).includes(TARGET_SESSION_TITLE)))
    throw new Error("Synthetic session API did not return the detail target");
}
