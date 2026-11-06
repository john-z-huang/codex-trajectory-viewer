import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertNoCliToolError } from "./cli-output.js";

export const INVALID_COMMAND = "__browser_cli_smoke_expected_invalid_command__";

export { resolveBrowserCommands } from "./cli-commands.js";

export function isolatedChildEnv(tempRoot, extra = {}) {
  const childHome = path.join(tempRoot, "cli-home");
  return {
    ...process.env,
    HOME: childHome,
    USERPROFILE: childHome,
    XDG_CONFIG_HOME: path.join(childHome, ".config"),
    XDG_CACHE_HOME: path.join(childHome, ".cache"),
    XDG_DATA_HOME: path.join(childHome, ".local", "share"),
    CODEX_HOME: path.join(tempRoot, "unused-codex-home"),
    CODEX_SQLITE_HOME: path.join(tempRoot, "unused-sqlite-home"),
    NO_UPDATE_NOTIFIER: "1",
    CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1",
    CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1",
    CI: "1",
    ...extra,
  };
}

export async function writeJson(filePath, value) {
  await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export async function runCliStep({
  state,
  artifactDir,
  step,
  entry,
  args,
  env,
  expectFailure = false,
  timeoutMs = 60000,
}) {
  requireRunningState(state, step);
  const command = startCommand({ artifactDir, step, entry, args, env });
  state.activeCommands.add(command.child);

  let result;
  try {
    result = await captureCommand(command, timeoutMs);
  } finally {
    state.activeCommands.delete(command.child);
  }

  await writeCommandArtifacts(artifactDir, result);
  validateCommandResult(result, { state, expectFailure, timeoutMs });
  return result;
}

function requireRunningState(state, step) {
  if (state.stopSignal && !isCleanupStep(step)) {
    throw new Error("Interrupted by " + state.stopSignal);
  }
}

function isCleanupStep(step) {
  return step.endsWith("-close") || step.endsWith("-stop");
}

function startCommand({ artifactDir, step, entry, args, env }) {
  const child = spawn(entry.command, [...entry.argsPrefix, ...args], {
    cwd: artifactDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  return {
    child,
    artifactDir,
    step,
    entry,
    args: [...entry.argsPrefix, ...args],
    startedAt: new Date().toISOString(),
  };
}

function captureCommand(command, timeoutMs) {
  const { child } = command;
  let stdout = "";
  let stderr = "";
  let spawnError;
  let timedOut = false;
  let killTimer;

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
    killTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
  }, timeoutMs);

  return new Promise((resolve) => {
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.once("error", (error) => (spawnError = error));
    child.once("close", (exitCode, signal) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        ...command,
        stdout,
        stderr,
        exitCode,
        signal: signal ?? null,
        timedOut,
        spawnError,
        finishedAt: new Date().toISOString(),
      });
    });
  });
}

async function writeCommandArtifacts(artifactDir, result) {
  const stepsDir = path.join(artifactDir, "steps");
  await mkdir(stepsDir, { recursive: true });
  await writeFile(
    path.join(stepsDir, result.step + ".stdout.txt"),
    result.stdout,
  );
  await writeFile(
    path.join(stepsDir, result.step + ".stderr.txt"),
    result.stderr,
  );
  await writeJson(path.join(stepsDir, result.step + ".json"), {
    step: result.step,
    command: result.entry.command,
    entry: result.entry.executable,
    args: result.args,
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    spawnError: result.spawnError?.message ?? null,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
  });
}

function validateCommandResult(result, options) {
  const { state, expectFailure, timeoutMs } = options;
  const cleanupStep = isCleanupStep(result.step);
  if (result.spawnError) throw result.spawnError;
  if (state.stopSignal && !cleanupStep)
    throw new Error("Interrupted by " + state.stopSignal);
  if (result.timedOut) {
    throw new Error(result.step + " timed out after " + timeoutMs + " ms");
  }
  requireExpectedExit(result, expectFailure);

  if (expectFailure) return;
  assertNoCliToolError(result.stdout, result.step);
  assertPageCheckPassed(result.step, result.stdout);
}

function requireExpectedExit(result, expectFailure) {
  const failedAsExpected = expectFailure && result.exitCode !== 0;
  const succeededAsExpected = !expectFailure && result.exitCode === 0;
  if (failedAsExpected || succeededAsExpected) return;

  const expected = expectFailure ? "a non-zero exit" : "exit code zero";
  throw new Error(result.step + " did not produce the expected " + expected);
}

function assertPageCheckPassed(step, stdout) {
  if (!step.endsWith("page-check")) return;
  const normalized = stdout.replaceAll('\\"', '"');
  if (!/"smokePassed"\s*:\s*true/.test(normalized)) {
    throw new Error(step + " did not return the page success marker");
  }
}
