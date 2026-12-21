import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertNetworkOutput, assertNoConsoleErrors } from "../cli-output.js";
import {
  INVALID_COMMAND,
  isolatedChildEnv,
  runCliStep,
  writeJson,
} from "../cli.js";
import { PAGE_SCRIPT, checksFor } from "../page-checks.js";
const PLAYWRIGHT_PAGE_SCRIPT = "async page=>page.evaluate(" + PAGE_SCRIPT + ")";
export async function runPlaywrightSmoke(harness, options) {
  const session = await prepareSession(harness, options);
  let result;
  let failure;

  try {
    await openPage(session);
    result = await inspectPage(session);
  } catch (error) {
    failure = error;
  }

  if (session.openAttempted) {
    try {
      await closeSession(session);
    } catch (cleanupError) {
      failure = combineFailures(failure, cleanupError);
    }
  }
  if (failure) throw failure;

  return {
    provider: "playwright",
    sessionId: session.sessionId,
    chromeExecutable: session.chromeExecutable,
    network: result.network,
    checks: checksFor(),
  };
}

async function prepareSession(harness, options) {
  const sessionId = "issue43-pw-" + randomUUID().slice(0, 8);
  const outputDir = path.join(harness.artifactDir, "playwright-output");
  const configPath = path.join(harness.artifactDir, "playwright.config.json");
  const scriptPath = path.join(harness.artifactDir, "playwright-page-check.js");
  await mkdir(outputDir, { recursive: true });
  await writeJson(configPath, {
    browser: {
      browserName: "chromium",
      isolated: true,
      launchOptions: {
        headless: true,
        executablePath: options.chromeExecutable,
      },
      contextOptions: { viewport: { width: 1280, height: 900 } },
    },
    outputDir,
    outputMode: "stdout",
    console: { level: "error" },
    network: { allowedOrigins: [harness.origin] },
    timeouts: { action: 10000, navigation: 30000 },
  });
  await writeFile(scriptPath, PLAYWRIGHT_PAGE_SCRIPT + "\n", "utf8");

  return {
    ...options,
    ...harness,
    state: options.state,
    sessionId,
    sessionArg: "-s=" + sessionId,
    outputDir,
    scriptPath,
    env: isolatedChildEnv(harness.tempRoot, {
      PLAYWRIGHT_CLI_SESSION: sessionId,
    }),
    openAttempted: false,
  };
}

async function openPage(session) {
  session.openAttempted = true;
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-open",
    entry: session.playwrightEntry,
    args: [
      session.sessionArg,
      "open",
      session.url,
      "--config=" + path.join(session.artifactDir, "playwright.config.json"),
    ],
    env: session.env,
  });
}

async function inspectPage(session) {
  await runPageCheck(session);
  await captureTreePage(session);
  await checkConsole(session);
  const network = await checkNetwork(session);
  await checkExpectedCliFailure(session);
  return { network };
}

async function captureTreePage(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-tree-screenshot",
    entry: session.playwrightEntry,
    args: [
      session.sessionArg,
      "screenshot",
      "--filename=" + path.join(session.artifactDir, "session-tree.png"),
    ],
    env: session.env,
  });
}

async function runPageCheck(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-page-check",
    entry: session.playwrightEntry,
    args: [session.sessionArg, "run-code", "--filename=" + session.scriptPath],
    env: session.env,
  });
}

async function checkConsole(session) {
  const output = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-console",
    entry: session.playwrightEntry,
    args: ["--json", session.sessionArg, "console", "error"],
    env: session.env,
  });
  assertNoConsoleErrors(output.stdout + "\n" + output.stderr, "Playwright CLI");
}

async function checkNetwork(session) {
  const output = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-requests",
    entry: session.playwrightEntry,
    args: ["--json", session.sessionArg, "requests", "--static"],
    env: session.env,
  });
  const apiPath = "/api/sessions";
  return assertNetworkOutput(
    output.stdout + "\n" + output.stderr,
    session.origin,
    "Playwright CLI",
    apiPath,
  );
}

async function checkExpectedCliFailure(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-expected-cli-failure",
    entry: session.playwrightEntry,
    args: [session.sessionArg, INVALID_COMMAND],
    env: session.env,
    expectFailure: true,
  });
}

async function closeSession(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-close",
    entry: session.playwrightEntry,
    args: [session.sessionArg, "close"],
    env: session.env,
  });
}

function combineFailures(primary, cleanup) {
  if (!primary) return cleanup;
  return new Error(
    (primary.message ?? String(primary)) +
      "; provider cleanup failed: " +
      (cleanup.message ?? String(cleanup)),
    { cause: primary },
  );
}
