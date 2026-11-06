import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

export const EXCLUDED_COPY_PATHS = new Set([
  "node_modules",
  ".git",
  ".serena",
  ".browser-artifacts",
  ".playwright-cli",
  "server-dist",
  "shared-dist",
  "host-dist",
  "dist",
]);

const FETCH_TIMEOUT_MS = 2000;
const STARTUP_TIMEOUT_MS = 15000;
const SHUTDOWN_TIMEOUT_MS = 3000;
const MAX_COMMAND_OUTPUT = 16000;

export async function runNpm({ args, cwd, environment }) {
  const command = process.platform === "win32" ? "npm.cmd" : "npm";
  const child = spawn(command, args, {
    cwd,
    env: environment,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  collectOutput(child.stdout, (chunk) => (output = keepRecent(output, chunk)));
  collectOutput(child.stderr, (chunk) => (output = keepRecent(output, chunk)));

  const exit = await waitForExit(child);
  if (exit.code === 0) return output;
  throw new Error(
    `npm ${args.join(" ")} failed (${exit.code}) in ${path.basename(cwd)}\n${output}`,
  );
}

function collectOutput(stream, accept) {
  stream.on("data", (chunk) => accept(chunk.toString()));
}

function keepRecent(previous, chunk) {
  return (previous + chunk).slice(-MAX_COMMAND_OUTPUT);
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
}

export async function hashes(root, relative = "") {
  const entries = await readDirectory(root, relative);
  const result = {};
  for (const entry of entries) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) {
      Object.assign(result, await hashes(root, name));
      continue;
    }
    if (entry.isFile()) {
      result[name] = await hashFile(path.join(root, name));
      continue;
    }
    throw new Error("Unexpected non-file build output: " + name);
  }
  return result;
}

async function readDirectory(root, relative) {
  try {
    return await readdir(path.join(root, relative), { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function hashFile(file) {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

export async function launchAndCheck({
  cwd,
  environment,
  check,
  args = ["start"],
}) {
  const command = process.platform === "win32" ? "npm.cmd" : "npm";
  const child = spawn(command, args, {
    cwd,
    env: environment,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = collectChildOutput(child);
  let failure;

  try {
    await waitUntilReady(child, output, check);
  } catch (error) {
    failure = error;
  }

  try {
    await stopChild(child);
  } catch (cleanupError) {
    failure = combineFailures(failure, cleanupError);
  }
  if (failure) throw failure;
}

function collectChildOutput(child) {
  let output = "";
  const append = (chunk) => (output += chunk.toString());
  collectOutput(child.stdout, append);
  collectOutput(child.stderr, append);
  return () => output;
}

async function waitUntilReady(child, readOutput, check) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let spawnError;
  child.once("error", (error) => (spawnError = error));

  while (true) {
    if (spawnError) throw spawnError;
    if (hasExited(child)) {
      throw new Error(
        "Isolated start exited (" +
          (child.signalCode ?? child.exitCode) +
          "): " +
          readOutput(),
      );
    }
    try {
      await check();
      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(
          "Isolated start check timed out: " +
            String(error) +
            "\n" +
            readOutput(),
          { cause: error },
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

async function stopChild(child) {
  const exited = waitForOwnedExit(child);
  if (!exited) return;
  signalChild(child, "SIGTERM");
  const timeout = setTimeout(
    () => signalChild(child, "SIGKILL"),
    SHUTDOWN_TIMEOUT_MS,
  );
  await exited;
  clearTimeout(timeout);
}

function waitForOwnedExit(child) {
  if (hasExited(child) || !child.pid) return null;

  let resolveExit;
  const exited = new Promise((resolve) => {
    resolveExit = resolve;
    child.once("exit", resolve);
  });
  if (hasExited(child)) {
    child.off("exit", resolveExit);
    return null;
  }
  return exited;
}

function hasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function signalChild(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function combineFailures(primary, cleanup) {
  if (!primary) return cleanup;
  return new Error(
    (primary.message ?? String(primary)) +
      "; child cleanup failed: " +
      (cleanup.message ?? String(cleanup)),
    { cause: primary },
  );
}

export async function reservePort() {
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not reserve a loopback port");
  }
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

export function timedFetch(url) {
  return fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}

export async function assertOrchestrationRoot(checkout) {
  const manifest = await readJson(path.join(checkout, "package.json"));
  assertNoRootDependencies(manifest);
  await assertEmptyRootLockfile(checkout);
  await assertNoApplicationFiles(checkout);
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

function assertNoRootDependencies(manifest) {
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    assert.equal(
      Object.keys(manifest[field] ?? {}).length,
      0,
      "The orchestration root must not declare " + field,
    );
  }
}

async function assertEmptyRootLockfile(checkout) {
  const lock = await readJson(path.join(checkout, "package-lock.json"));
  const rootDependencies = Object.keys(lock.packages ?? {}).filter((name) =>
    name.startsWith("node_modules/"),
  );
  assert.deepEqual(
    rootDependencies,
    [],
    "The root lockfile must not retain application dependencies",
  );
}

async function assertNoApplicationFiles(checkout) {
  const entries = await readdir(checkout);
  const forbidden = entries.filter(isApplicationFile);
  assert.deepEqual(
    forbidden,
    [],
    "Application source, test, config and dependencies must belong to their packages",
  );
}

function isApplicationFile(name) {
  const namedFiles = [
    "src",
    "server",
    "test",
    "config",
    "index.html",
    "node_modules",
  ];
  return (
    namedFiles.includes(name) ||
    /^tsconfig(?:\..+)?\.json$/.test(name) ||
    /^vite\.config\./.test(name)
  );
}
