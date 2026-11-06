import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import viteConfig from "../../trajectory-web/vite.config.js";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(SCRIPT_DIR, "../..");
const WEB_ROOT = path.join(PROJECT_ROOT, "trajectory-web");
const SERVER_ROOT = path.join(PROJECT_ROOT, "trajectory-server");
const webRequire = createRequire(path.join(WEB_ROOT, "package.json"));
export const TARGET_SESSION_TITLE = "CLI smoke detail target";
export const JSONL_BODY = "Synthetic JSONL body rendered in the browser CLI smoke.";
export const SQLITE_BODY = "Synthetic SQLite history row for the browser CLI smoke.";
export const LOG_BODY = "SYNTHETIC_LOG_BROWSER_SENTINEL";

function isoStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function createDatabase(filePath, schema, rows = []) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const database = new DatabaseSync(filePath);
  try {
    database.exec(schema);
    for (const row of rows) {
      database.prepare(row.sql).run(...row.values);
    }
  } finally {
    database.close();
  }
}

async function createSyntheticFixtures(tempRoot) {
  const sourceFiles = [];
  const home = path.join(tempRoot, "codex-home");
  const sqliteHome = path.join(tempRoot, "sqlite-home");
  const sessionsDir = path.join(home, "sessions", "2026", "11", "02");
  await mkdir(sessionsDir, { recursive: true });
  await mkdir(sqliteHome, { recursive: true });

  const fixtures = [
    {
      id: randomUUID(),
      title: "CLI smoke primary row",
      cwd: "/synthetic/browser-cli/primary",
      timestamp: "2026-11-02T11:00:00.000Z",
      message: "Synthetic primary rollout row.",
    },
    {
      id: randomUUID(),
      title: TARGET_SESSION_TITLE,
      cwd: "/synthetic/browser-cli/detail-target",
      timestamp: "2026-11-02T10:55:00.000Z",
      message: JSONL_BODY,
    },
  ];

  for (const fixture of fixtures) {
    const timestampPart = fixture.timestamp.slice(0, 19).replace(/:/g, "-");
    const filename = "rollout-" + timestampPart + "-" + fixture.id + ".jsonl";
    const records = [
      {
        timestamp: fixture.timestamp,
        type: "session_meta",
        payload: {
          id: fixture.id,
          name: fixture.title,
          title: fixture.title,
          cwd: fixture.cwd,
          initial_user_message: fixture.message,
        },
      },
      {
        timestamp: fixture.timestamp,
        type: "event_msg",
        payload: { type: "user_message", message: fixture.message },
      },
    ];
    const filePath = path.join(sessionsDir, filename);
    await writeFile(filePath, records.map((record) => JSON.stringify(record)).join("\n") + "\n", "utf8");
    sourceFiles.push(filePath);
  }

  const stateRows = fixtures.map((fixture) => ({
    sql: "INSERT INTO threads (id, title, name, cwd, model, tokens_used, source, archived, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    values: [fixture.id, fixture.title, fixture.title, fixture.cwd, "browser-smoke", 12, "synthetic", 0, Date.parse(fixture.timestamp)],
  }));
  await createDatabase(
    path.join(sqliteHome, "state_5.sqlite"),
    "CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, name TEXT, cwd TEXT, model TEXT, tokens_used INTEGER, source TEXT, archived INTEGER, updated_at_ms INTEGER);",
    stateRows,
  );

  const target = fixtures.find((fixture) => fixture.title === TARGET_SESSION_TITLE);
  await createDatabase(
    path.join(sqliteHome, "thread_history_1.sqlite"),
    "CREATE TABLE thread_turns (thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, summary TEXT);" +
      "CREATE TABLE thread_items (thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, item_type TEXT, item_json TEXT, content TEXT);",
    [
      {
        sql: "INSERT INTO thread_turns (thread_id, turn_id, rollout_ordinal, summary) VALUES (?, ?, ?, ?)",
        values: [target.id, "synthetic-turn-1", 1, "Synthetic browser smoke turn"],
      },
      {
        sql: "INSERT INTO thread_items (thread_id, turn_id, rollout_ordinal, item_type, item_json, content) VALUES (?, ?, ?, ?, ?, ?)",
        values: [
          target.id,
          "synthetic-turn-1",
          1,
          "assistant_message",
          JSON.stringify({ type: "assistant_message", text: SQLITE_BODY }),
          SQLITE_BODY,
        ],
      },
    ],
  );

  await createDatabase(
    path.join(sqliteHome, "goals_1.sqlite"),
    "CREATE TABLE thread_goals (thread_id TEXT, goal_id TEXT, content TEXT);",
  );

  sourceFiles.push(...["state_5.sqlite", "thread_history_1.sqlite", "goals_1.sqlite"].map(name => path.join(sqliteHome, name)));
  return { home, sqliteHome, sessions: fixtures, sourceFiles };
}

async function sourceHashes(files) {
  return Promise.all(files.map(async file => createHash("sha256").update(await readFile(file)).digest("hex")));
}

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
  if (!address || typeof address === "string") throw new Error("Could not determine the isolated API port");
  return address.port;
}

async function closeNodeServer(server) {
  if (!server?.listening) return;
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

async function pathExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function canonicalPath(targetPath) {
  const absolute = path.resolve(targetPath);
  let existing = absolute;
  const suffix = [];
  while (!(await pathExists(existing))) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    suffix.unshift(path.basename(existing));
    existing = parent;
  }
  return path.join(await realpath(existing), ...suffix);
}

function overlaps(left, right) {
  const relative = path.relative(left, right);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

async function assertSafeArtifactRoot(artifactRoot) {
  const defaultCodexHome = path.join(os.homedir(), ".codex");
  const codexHome = process.env.CODEX_HOME || defaultCodexHome;
  const sqliteHome = process.env.CODEX_SQLITE_HOME || codexHome;
  const outputPath = await canonicalPath(artifactRoot);
  const protectedPaths = await Promise.all([...new Set([defaultCodexHome, codexHome, sqliteHome])].map(canonicalPath));
  if (protectedPaths.some((protectedPath) => overlaps(outputPath, protectedPath) || overlaps(protectedPath, outputPath))) {
    throw new Error("Browser artifacts or temporary path overlaps CODEX_HOME/CODEX_SQLITE_HOME; choose a separate BROWSER_ARTIFACT_DIR or TMPDIR");
  }
}

export async function createBrowserHarness({ artifactRoot, label = "browser", target = "main" } = {}) {
  const resolvedArtifactRoot = path.resolve(artifactRoot ?? path.join(PROJECT_ROOT, ".browser-artifacts"));
  await assertSafeArtifactRoot(resolvedArtifactRoot);
  // Check the temporary directory base before mkdtemp creates anything. TMPDIR can point into CODEX_HOME.
  await assertSafeArtifactRoot(os.tmpdir());
  const runId = label + "-" + isoStamp() + "-" + randomUUID().slice(0, 8);
  const artifactDir = path.join(resolvedArtifactRoot, runId);
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "codex-trajectory-viewer-" + label + "-"));

  let apiServer;
  let logger;
  let viteServer;
  let logWebServer;
  let cleanupPromise;
  let fixtures;
  let initialHashes;

  function cleanup() {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      const errors = [];
      let fixturesUnchanged = null;
      try {
        if (viteServer) await viteServer.close();
        if (logWebServer) await closeNodeServer(logWebServer);
      } catch (error) {
        errors.push("Vite close: " + String(error?.message ?? error));
      }
      try {
        await closeNodeServer(apiServer);
      } catch (error) {
        errors.push("API close: " + String(error?.message ?? error));
      }
      try {
        if (logger) await logger.close();
      } catch (error) {
        errors.push("memory logger close: " + String(error?.message ?? error));
      }
      if (initialHashes) {
        try {
          fixturesUnchanged = JSON.stringify(await sourceHashes(fixtures.sourceFiles)) === JSON.stringify(initialHashes);
          if (!fixturesUnchanged) errors.push("synthetic source files changed during browser validation");
        } catch (error) { errors.push("fixture hash check: " + String(error?.message ?? error)); }
      }
      try {
        await rm(tempRoot, { recursive: true, force: true });
      } catch (error) {
        errors.push("temporary fixture cleanup: " + String(error?.message ?? error));
      }
      return { tempRootRemoved: !(await pathExists(tempRoot)), fixturesUnchanged, errors };
    })();
    return cleanupPromise;
  }

  try {
    // Re-check the actual created path in case a symlink or temporary-root mapping changed.
    await assertSafeArtifactRoot(tempRoot);
    await mkdir(artifactDir, { recursive: true });
    if (target === "logs") {
      const logRoot = path.join(tempRoot, "synthetic-logs");
      const date = path.join(logRoot, "2026-11-06");
      await mkdir(date, { recursive: true });
      const file = path.join(date, "server-" + "b".repeat(32) + "-1.jsonl");
      await writeFile(file, [
        JSON.stringify({ time: "2026-11-06T00:00:00.000Z", level: "info", source: "server", event: "synthetic.log.ready", message: LOG_BODY, operation_id: "synthetic-operation", request_id: "synthetic-request" }),
        "{malformed synthetic log row", JSON.stringify({ unknown_event: "synthetic unknown log" }),
      ].join("\n") + "\n");
      fixtures = { sourceFiles: [file], logRoot };
      initialHashes = await sourceHashes(fixtures.sourceFiles);
      const { createLogServer } = await import(pathToFileURL(path.join(PROJECT_ROOT, "log-server/server-dist/index.js")).href);
      const { createLogWebServer } = await import(pathToFileURL(path.join(PROJECT_ROOT, "log-web/host-dist/index.js")).href);
      apiServer = createLogServer({ logRoot });
      const apiPort = await listen(apiServer);
      logWebServer = createLogWebServer({ root: path.join(PROJECT_ROOT, "log-web"), apiPort });
      const webPort = await listen(logWebServer);
      const url = "http://127.0.0.1:" + webPort;
      const response = await fetch(url + "/api/logs", { signal: AbortSignal.timeout(3000) });
      if (!response.ok || (await response.json()).files.length !== 1) throw new Error("Synthetic production log proxy did not discover its fixture");
      return { runId, artifactDir, tempRoot, url, target, origin: url, fixtures, cleanup };
    }
    fixtures = await createSyntheticFixtures(tempRoot);
    initialHashes = await sourceHashes(fixtures.sourceFiles);
    const serverModulePath = path.join(SERVER_ROOT, "server-dist", "index.js");
    const { createAppServer } = await import(pathToFileURL(serverModulePath).href);
    const { createAppLogger } = await import(pathToFileURL(path.join(SERVER_ROOT, "server-dist", "logger.js")).href);
    logger = createAppLogger({ sink: { async write() {}, async close() {} } });
    apiServer = createAppServer({
      home: fixtures.home,
      sqliteHome: fixtures.sqliteHome,
      root: WEB_ROOT,
      logger,
    });
    const apiPort = await listen(apiServer);

    const { createServer } = await import(pathToFileURL(webRequire.resolve("vite")).href);
    const apiTarget = "http://127.0.0.1:" + apiPort;
    const configuredProxy = viteConfig.server.proxy["/api"];
    if (!configuredProxy) throw new Error("The application must configure its /api proxy");
    const apiProxy = typeof configuredProxy === "string" ? apiTarget : { ...configuredProxy, target: apiTarget };
    const signalListeners = new Set(process.listeners("SIGTERM"));
    viteServer = await createServer({
      root: WEB_ROOT,
      configFile: path.join(WEB_ROOT, "vite.config.js"),
      plugins: [{ name: "browser-smoke-favicon", configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url?.split("?")[0] === "/favicon.ico") { response.writeHead(204).end(); return; }
          next();
        });
      } }],
      server: {
        host: "127.0.0.1",
        port: 0,
        strictPort: true,
        hmr: false,
        proxy: { "/api": apiProxy },
      },
      logLevel: "warn",
    });
    // Vite's standalone signal handler exits the process before CLI cleanup finishes.
    // This harness owns shutdown; retain every listener that predated this server.
    for (const listener of process.listeners("SIGTERM")) {
      if (!signalListeners.has(listener)) process.off("SIGTERM", listener);
    }
    await viteServer.listen();
    const address = viteServer.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("Could not determine the isolated Vite port");
    const url = "http://127.0.0.1:" + address.port;

    const response = await fetch(url + "/api/sessions", { cache: "no-store" });
    if (!response.ok) throw new Error("Synthetic session API returned HTTP " + response.status);
    const payload = await response.json();
    const sessions = Array.isArray(payload) ? payload : payload.sessions;
    if (!Array.isArray(sessions) || sessions.length !== fixtures.sessions.length) {
      throw new Error("Synthetic session API returned " + (sessions?.length ?? "no") + " sessions; expected " + fixtures.sessions.length);
    }
    const titles = sessions.map((session) => session.name ?? session.title ?? session.initial_user_message ?? session.preview);
    if (!titles.some((title) => String(title).includes(TARGET_SESSION_TITLE))) {
      throw new Error("Synthetic session API did not return the detail target");
    }

    return {
      runId,
      artifactDir,
      tempRoot,
      url,
      origin: new URL(url).origin,
      fixtures,
      target,
      cleanup,
    };
  } catch (error) {
    const cleanupResult = await cleanup();
    const cleanupDetails = [
      ...(cleanupResult.errors ?? []),
      ...(cleanupResult.tempRootRemoved ? [] : ["temporary fixtures directory was not removed"]),
    ];
    const cleanupMessage = cleanupDetails.length ? "; cleanup failed: " + cleanupDetails.join("; ") : "";
    throw new Error(String(error?.message ?? error) + cleanupMessage, { cause: error });
  }
}
