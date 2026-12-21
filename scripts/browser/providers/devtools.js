import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertNetworkOutput,
  assertNoConsoleErrors,
  findPageId,
} from "../cli-output.js";
import { INVALID_COMMAND, isolatedChildEnv, runCliStep } from "../cli.js";
import { PAGE_SCRIPT, checksFor } from "../page-checks.js";
export async function runDevtoolsSmoke(harness, options) {
  const session = prepareSession(harness, options);
  let result;
  let failure;

  try {
    await startDaemon(session);
    result = await inspectPage(session);
  } catch (error) {
    failure = error;
  }

  if (session.daemonStartAttempted) {
    try {
      await stopDaemon(session);
    } catch (cleanupError) {
      failure = combineFailures(failure, cleanupError);
    }
  }
  if (failure) throw failure;

  return {
    provider: "devtools",
    sessionId: session.sessionId,
    pageId: result.pageId,
    network: result.network,
    checks: checksFor(),
  };
}

function prepareSession(harness, options) {
  const sessionId = randomUUID();
  const profileDir = path.join(harness.tempRoot, "chrome-user-data");
  const allowedPattern = harness.origin + "/*";
  const env = isolatedChildEnv(harness.tempRoot, {
    CD4A_INTERNAL_DAEMON_SESSION_ID: sessionId,
    CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1",
    CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1",
  });

  return {
    ...options,
    ...harness,
    state: options.state,
    sessionId,
    profileDir,
    allowedHttpPattern: allowedPattern,
    allowedWebSocketPattern: allowedPattern.replace("http:", "ws:"),
    env,
    daemonStartAttempted: false,
  };
}

async function startDaemon(session) {
  // 清理步骤只针对本次创建的 daemon session ID。
  session.daemonStartAttempted = true;
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-start",
    entry: session.devtoolsEntry,
    args: [
      "start",
      "--headless",
      "--executablePath=" + session.chromeExecutable,
      "--workspace=" + session.artifactDir,
      "--userDataDir=" + session.profileDir,
      "--no-usage-statistics",
      "--no-performance-crux",
      "--allowedUrlPattern=" + session.allowedHttpPattern,
      "--allowedUrlPattern=" + session.allowedWebSocketPattern,
      "--chromeArg=--disable-background-networking",
    ],
    env: session.env,
  });
}

async function inspectPage(session) {
  await openPage(session);
  const pageId = await identifyPage(session);
  await evaluatePage(session, pageId);
  await captureTreePage(session, pageId);
  const consoleOutput = await readConsole(session, pageId);
  const network = await readNetwork(session, pageId);
  assertNoConsoleErrors(consoleOutput, "Chrome DevTools CLI");
  await checkExpectedCliFailure(session);
  return { pageId, network };
}

async function captureTreePage(session, pageId) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-tree-screenshot",
    entry: session.devtoolsEntry,
    args: [
      "take_screenshot",
      String(pageId),
      "--filePath=" + path.join(session.artifactDir, "session-tree.png"),
    ],
    env: session.env,
  });
}

async function openPage(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-new-page",
    entry: session.devtoolsEntry,
    args: ["new_page", session.url, "--timeout=30000", "--output-format=json"],
    env: session.env,
  });
}

async function identifyPage(session) {
  const result = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-list-pages",
    entry: session.devtoolsEntry,
    args: ["list_pages", "--output-format=json"],
    env: session.env,
  });
  const pageId = findPageId(result.stdout + "\n" + result.stderr, session.url);
  if (pageId != null) return pageId;

  throw new Error("Chrome DevTools CLI did not report the synthetic page ID");
}

async function evaluatePage(session, pageId) {
  const scriptPath = path.join(session.artifactDir, "devtools-page-check.js");
  await writeFile(scriptPath, DEVTOOLS_PAGE_SCRIPT + "\n", "utf8");
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-page-check",
    entry: session.devtoolsEntry,
    args: [
      "evaluate_script",
      "--sourcePath=" + scriptPath,
      "--pageId=" + pageId,
      "--output-format=json",
    ],
    env: session.env,
  });
}

async function readConsole(session, pageId) {
  const result = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-console",
    entry: session.devtoolsEntry,
    args: ["list_console_messages", String(pageId), "--output-format=json"],
    env: session.env,
  });
  return result.stdout + "\n" + result.stderr;
}

async function readNetwork(session, pageId) {
  const result = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-network",
    entry: session.devtoolsEntry,
    args: ["list_network_requests", String(pageId), "--output-format=json"],
    env: session.env,
  });
  const apiPath = "/api/sessions";
  return assertNetworkOutput(
    result.stdout + "\n" + result.stderr,
    session.origin,
    "Chrome DevTools CLI",
    apiPath,
  );
}

async function checkExpectedCliFailure(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-expected-cli-failure",
    entry: session.devtoolsEntry,
    args: [INVALID_COMMAND],
    env: session.env,
    expectFailure: true,
  });
}

async function stopDaemon(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-stop",
    entry: session.devtoolsEntry,
    args: ["stop"],
    env: session.env,
    timeoutMs: 30000,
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

const DEVTOOLS_PAGE_SCRIPT = PAGE_SCRIPT;
