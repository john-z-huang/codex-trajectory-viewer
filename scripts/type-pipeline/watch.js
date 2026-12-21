import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  appendFile,
  cp,
  mkdir,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { compile } from "./compiler.js";

const WATCH_TIMEOUT_MS = 15000;
const WATCH_POLL_MS = 50;
const SHARED_PROBE = 'export const WATCH_PROBE = "synthetic-watch-update";\n';

export async function verifySharedWatch(root, tempRoot) {
  const workspace = await prepareWatchWorkspace(root, tempRoot);
  const watchers = {};
  let failure;

  try {
    await verifyInitialWatchState(workspace, watchers);
    await verifySharedUpdateRestart(workspace, watchers);
  } catch (error) {
    failure = error;
  }

  try {
    await stopWatchers(watchers);
  } catch (cleanupError) {
    failure = combineFailures(failure, cleanupError);
  }
  if (failure) throw failure;
}

async function verifyInitialWatchState(workspace, watchers) {
  await verifyInitialSharedBuild(workspace);
  watchers.shared = startSharedCompiler(workspace);
  await waitForWatchText(watchers, {
    name: "shared",
    text: "Watching for file changes",
    label: "initial shared watch compilation",
  });
  await prepareNodeWatchTarget(workspace);
  watchers.node = startNodeRuntime(workspace);
  await waitForWatchText(watchers, {
    name: "node",
    text: "synthetic-server-ready:",
    label: "compiled Node watch initial startup",
  });
  assert.match(
    watchers.node.output(),
    /synthetic-shared-import:.*\/packages\/session-preview\/dist\/session-preview\.js/,
  );
}

async function verifySharedUpdateRestart(workspace, watchers) {
  await appendFile(workspace.sharedSource, "\n" + SHARED_PROBE);
  await waitForCompiledProbe(workspace, watchers);
  await waitForRuntimeRestart(watchers.node);
}

async function prepareWatchWorkspace(root, tempRoot) {
  const sharedRoot = path.join(tempRoot, "packages/session-preview");
  await mkdir(sharedRoot, { recursive: true });
  await cp(
    path.join(root, "tsconfig.base.json"),
    path.join(tempRoot, "tsconfig.base.json"),
  );
  await copySharedSources(root, sharedRoot);
  await writeFile(path.join(tempRoot, "package.json"), '{"type":"module"}');

  return {
    root,
    tempRoot,
    sharedRoot,
    sharedSource: path.join(sharedRoot, "session-preview.ts"),
    sharedCompiler: path.join(
      root,
      "packages/session-preview/node_modules/typescript/bin/tsc",
    ),
    sharedConfig: path.join(sharedRoot, "tsconfig.json"),
  };
}

async function copySharedSources(root, sharedRoot) {
  for (const file of ["session-preview.ts", "tsconfig.json", "package.json"]) {
    await cp(
      path.join(root, "packages/session-preview", file),
      path.join(sharedRoot, file),
    );
  }
}

async function verifyInitialSharedBuild(workspace) {
  const result = await compile({
    args: ["-p", workspace.sharedConfig],
    compiler: workspace.sharedCompiler,
  });
  assert.equal(result.code, 0, result.output);

  const javascript = await readFile(
    path.join(workspace.sharedRoot, "dist/session-preview.js"),
    "utf8",
  );
  const declaration = await readFile(
    path.join(workspace.sharedRoot, "dist/session-preview.d.ts"),
    "utf8",
  );
  assert.match(javascript, /export function withoutSetupBlocks/);
  assert.match(
    declaration,
    /export declare function withoutSetupBlocks\(text: string\): string/,
  );
}

function startSharedCompiler(workspace) {
  return startLoggedProcess(
    process.execPath,
    [
      workspace.sharedCompiler,
      "-p",
      workspace.sharedConfig,
      "--watch",
      "--preserveWatchOutput",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

async function prepareNodeWatchTarget(workspace) {
  const serverRoot = path.join(workspace.tempRoot, "apps/server");
  await mkdir(path.join(serverRoot, "node_modules/@codex-trajectory"), {
    recursive: true,
  });
  await cp(
    path.join(workspace.root, "apps/server/server-dist"),
    path.join(serverRoot, "server-dist"),
    { recursive: true },
  );
  await cp(
    path.join(workspace.root, "apps/server/package.json"),
    path.join(serverRoot, "package.json"),
  );
  await symlink(
    workspace.sharedRoot,
    path.join(serverRoot, "node_modules/@codex-trajectory/session-preview"),
    "junction",
  );
  await symlink(
    path.join(workspace.root, "apps/server/node_modules/effect"),
    path.join(serverRoot, "node_modules/effect"),
    "junction",
  );
  await assertServerUsesSharedPackage(serverRoot);
  await createWatchEntry(workspace, serverRoot);
}

async function assertServerUsesSharedPackage(serverRoot) {
  const distribution = path.join(serverRoot, "server-dist");
  const pending = [path.join(distribution, "index.js")];
  const visited = new Set();
  // 沿编译后的静态依赖检查包入口，允许发现逻辑在内部模块间调整。
  while (pending.length) {
    const file = pending.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    const source = await readFile(file, "utf8");
    if (/from ["']@codex-trajectory\/session-preview["']/.test(source)) return;
    for (const match of source.matchAll(
      /\b(?:from\s*|import\s*)["'](\.[^"']+\.js)["']/g,
    )) {
      const dependency = path.resolve(path.dirname(file), match[1]);
      if (dependency.startsWith(distribution + path.sep))
        pending.push(dependency);
    }
  }
  assert.fail(
    "Compiled session discovery must import the compiled shared package",
  );
}

async function createWatchEntry(workspace, serverRoot) {
  const home = path.join(workspace.tempRoot, "watch-synthetic-codex");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  const entry = path.join(serverRoot, "watch-entry.mjs");
  const source = `import { createAppServer } from './server-dist/index.js';
console.log('synthetic-shared-import:' + import.meta.resolve('@codex-trajectory/session-preview'));
const home = ${JSON.stringify(home)};
const server = createAppServer({client:{async request(){return {data:[],nextCursor:null}}},home, sqliteHome: home, root: ${JSON.stringify(workspace.tempRoot)}});
server.listen(0, '127.0.0.1', () => console.log('synthetic-server-ready:' + server.address().port));
`;
  await writeFile(entry, source);
  workspace.nodeWatchEntry = entry;
  workspace.nodeWatchHome = home;
}

function startNodeRuntime(workspace) {
  return startLoggedProcess(
    process.execPath,
    ["--watch", workspace.nodeWatchEntry],
    {
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: nodeWatchEnvironment(workspace.nodeWatchHome),
    },
  );
}

function nodeWatchEnvironment(home) {
  return {
    ...process.env,
    NODE_OPTIONS: "",
    CODEX_HOME: home,
    CODEX_SQLITE_HOME: home,
  };
}

function startLoggedProcess(command, args, options) {
  const child = spawn(command, args, options);
  let output = "";
  let spawnError;
  child.stdout.on("data", (chunk) => (output += chunk.toString()));
  child.stderr.on("data", (chunk) => (output += chunk.toString()));
  child.once("error", (error) => (spawnError = error));
  return {
    child,
    output: () => output,
    spawnError: () => spawnError,
    detached: options.detached === true,
  };
}

async function waitForWatchText(watchers, { name, text, label }) {
  await waitForCondition(
    watchers,
    () => watchers[name]?.output().includes(text) ?? false,
    label,
  );
}

async function waitForCompiledProbe(workspace, watchers) {
  const outputPath = path.join(workspace.sharedRoot, "dist/session-preview.js");
  await waitForCondition(
    watchers,
    async () => {
      try {
        return (await readFile(outputPath, "utf8")).includes(
          "synthetic-watch-update",
        );
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
      }
    },
    "shared watch output update",
  );
}

async function waitForRuntimeRestart(runtime) {
  await waitForCondition(
    { node: runtime },
    () =>
      (runtime.output().match(/synthetic-server-ready:/g) ?? []).length >= 2,
    "Node watch restart after shared dependency update",
  );
}

async function waitForCondition(watchers, condition, label) {
  const deadline = Date.now() + WATCH_TIMEOUT_MS;
  while (!(await condition())) {
    assertWatchersAlive(watchers, label);
    if (Date.now() > deadline) {
      throw new Error(
        "Timed out waiting for " + label + ": " + watcherOutput(watchers),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, WATCH_POLL_MS));
  }
}

function assertWatchersAlive(watchers, label) {
  for (const [name, watcher] of Object.entries(watchers)) {
    if (watcher.spawnError()) throw watcher.spawnError();
    if (watcher.child.exitCode != null || watcher.child.signalCode != null) {
      throw new Error(
        name + " watcher exited before " + label + "\n" + watcher.output(),
      );
    }
  }
}

function watcherOutput(watchers) {
  return Object.values(watchers)
    .map((watcher) => watcher.output())
    .join("\n");
}

async function stopWatchers(watchers) {
  let failure;
  for (const name of ["node", "shared"]) {
    try {
      await stopWatcher(watchers[name]);
    } catch (error) {
      failure = combineFailures(failure, error);
    }
  }
  if (failure) throw failure;
}

async function stopWatcher(watcher) {
  if (!watcher || !isRunning(watcher.child)) return;

  const exited = new Promise((resolve) => watcher.child.once("exit", resolve));
  signalWatcher(watcher, "SIGTERM");
  const forceKill = setTimeout(() => signalWatcher(watcher, "SIGKILL"), 3000);
  await exited;
  clearTimeout(forceKill);
}

function isRunning(child) {
  return (
    child.exitCode == null && child.signalCode == null && child.pid != null
  );
}

function signalWatcher(watcher, signal) {
  const { child } = watcher;
  try {
    if (process.platform === "win32" || !watcher.detached) child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function combineFailures(primary, cleanup) {
  if (!primary) return cleanup;
  return new Error(
    (primary.message ?? String(primary)) +
      "; watch cleanup failed: " +
      (cleanup.message ?? String(cleanup)),
    { cause: primary },
  );
}
