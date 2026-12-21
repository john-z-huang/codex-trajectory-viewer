import assert from "node:assert/strict";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  hashes,
  launchAndCheck,
  reservePort,
  runPnpm,
  timedFetch,
} from "./support.js";

export async function verifyMainCompiledRuntime({
  checkout,
  tempRoot,
  environment,
  evidence,
}) {
  await runPnpm({ args: ["run", "build"], cwd: checkout, environment });
  const runtime = await createMainRuntime(checkout, tempRoot);
  const source = await createStartupFixture(environment);
  const port = await reservePort();
  await launchAndCheck({
    cwd: runtime.serverRoot,
    environment: {
      ...environment,
      PORT: String(port),
    },
    check: () => verifyStartupRoutes(port),
  });

  assert.equal(await readFile(source.file, "utf8"), source.body);
  evidence.mainCompiledRuntime = true;
  console.log(
    "Compiled main pnpm start passed with only its declared compiled shared package and Web assets",
  );
}

async function createMainRuntime(checkout, tempRoot) {
  const runtimeRoot = path.join(tempRoot, "main-runtime");
  const serverRoot = path.join(runtimeRoot, "apps/server");
  await mkdir(serverRoot, { recursive: true });
  await copyRuntimeInputs(checkout, runtimeRoot, serverRoot);
  await assertCompiledRuntime(runtimeRoot, serverRoot);
  return { runtimeRoot, serverRoot };
}

async function copyRuntimeInputs(checkout, runtimeRoot, serverRoot) {
  await copyItems(path.join(checkout, "apps/server"), serverRoot, [
    "server-dist",
    "package.json",
  ]);
  await cp(
    path.join(checkout, "apps/web/dist"),
    path.join(runtimeRoot, "apps/web/dist"),
    { recursive: true },
  );

  const effect = path.join(serverRoot, "node_modules/effect");
  await mkdir(effect, { recursive: true });
  await copyItems(
    path.join(checkout, "apps/server/node_modules/effect"),
    effect,
    ["package.json", "dist"],
  );
  const sharedRuntime = path.join(
    serverRoot,
    "node_modules/@codex-trajectory/rollout-preview",
  );
  await mkdir(sharedRuntime, { recursive: true });
  await copyItems(
    path.join(checkout, "packages/rollout-preview"),
    sharedRuntime,
    ["package.json", "dist"],
  );
}

async function copyItems(sourceRoot, destination, items) {
  for (const item of items) {
    await cp(path.join(sourceRoot, item), path.join(destination, item), {
      recursive: true,
    });
  }
}

async function assertCompiledRuntime(runtimeRoot, serverRoot) {
  const files = Object.keys(await hashes(runtimeRoot));
  const sourceFiles = files.filter((file) => /\.(?:tsx?|jsx)$/.test(file));
  assert.ok(
    sourceFiles.every((file) => file.endsWith(".d.ts")),
    "Compiled runtime must not contain TypeScript or JSX source",
  );
  assert.ok(
    !files.some((file) =>
      /node_modules\/(?:typescript|react(?:-dom)?)\//.test(file),
    ),
    "Compiled runtime must not require compiler or React packages",
  );
  assert.deepEqual(await packageNames(path.join(serverRoot, "node_modules")), [
    "@codex-trajectory",
    "effect",
  ]);
  assert.deepEqual(
    await packageNames(
      path.join(serverRoot, "node_modules/@codex-trajectory/rollout-preview"),
    ),
    ["dist", "package.json"],
  );
}

async function packageNames(directory) {
  return (await readdir(directory)).sort();
}

async function createStartupFixture(environment) {
  const home = path.join(environment.CODEX_HOME, "sessions");
  await mkdir(home, { recursive: true });
  const file = path.join(home, "startup.jsonl");
  const body = startupRollout();
  await writeFile(file, body);
  return { file, body };
}

function startupRollout() {
  const records = [
    {
      type: "session_meta",
      payload: {
        id: "synthetic-startup",
        timestamp: "2026-11-06T00:00:00Z",
        cwd: "/synthetic/startup",
      },
    },
    {
      type: "event_msg",
      payload: {
        type: "user_message",
        message: "synthetic production startup",
      },
    },
  ];
  return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
}

async function verifyStartupRoutes(port) {
  const base = "http://127.0.0.1:" + port;
  await assertMainHtml(base);
  const sessions = await requestJson(base + "/api/sessions");
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].preview, "synthetic production startup");
  await assertSessionWindow(base, sessions[0].id);
  for (const route of [
    "/api/logs",
    "/api/logs/health",
    "/api/mcp/health",
    "/api/mcp/sessions",
  ]) {
    assert.equal((await timedFetch(base + route)).status, 404, route);
  }
  for (const route of ["/api/logs", "/api/mcp/query"]) {
    assert.equal(
      (
        await fetch(base + route, {
          method: "POST",
          signal: AbortSignal.timeout(2000),
        })
      ).status,
      405,
      route,
    );
  }
}

async function assertMainHtml(base) {
  const html = await timedFetch(base);
  assert.equal(html.status, 200);
  assert.match(await html.text(), /<div id="root"><\/div>/);
}

async function assertSessionWindow(base, sessionId) {
  const page = await requestJson(base + "/api/sessions/" + sessionId);
  assert.equal(page.turns[0].items[0].id, "in");
}

async function requestJson(url) {
  const response = await timedFetch(url);
  assert.equal(response.status, 200);
  return response.json();
}
