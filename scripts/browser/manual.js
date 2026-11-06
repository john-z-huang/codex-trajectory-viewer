import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  cleanHarness,
  errorMessage,
  includeCleanupFailures,
} from "./cleanup.js";
import { writeJson } from "./cli.js";
import { createBrowserHarness } from "./harness.js";
import {
  createSignalState,
  installSignalHandlers,
  setExitCode,
  waitForStopSignal,
} from "./signals.js";

export async function serveHarness(
  artifactRoot,
  target = "main",
  { createHarness = createBrowserHarness, processApi = process } = {},
) {
  const session = createManualSession(processApi);
  let failure;

  try {
    await startManualSession({
      session,
      artifactRoot,
      target,
      createHarness,
    });
  } catch (error) {
    failure = error;
  }

  failure = await cleanupManualSession(session, failure);
  finishManualSession(session, failure, processApi);
}

function createManualSession(processApi) {
  const state = createSignalState();
  const startupController = new AbortController();
  state.abortControllers.add(startupController);
  return {
    state,
    startupController,
    removeSignalHandlers: installSignalHandlers(state, processApi),
  };
}

async function startManualSession({
  session,
  artifactRoot,
  target,
  createHarness,
}) {
  session.harness = await createHarness({
    artifactRoot,
    label: target + "-manual",
    target,
    signal: session.startupController.signal,
  });
  const manualPath = path.join(session.harness.artifactDir, "manual.json");
  await writeJson(manualPath, manualSessionDetails(session.harness));
  printManualHarnessDetails(session.harness, manualPath);
  await waitForStopSignal(session.state);
}

async function cleanupManualSession(session, failure) {
  try {
    if (!session.harness) return failure;
    const cleanup = await cleanHarness(session.harness);
    return includeCleanupFailures(failure, cleanup);
  } finally {
    session.state.abortControllers.delete(session.startupController);
    session.removeSignalHandlers();
  }
}

function finishManualSession(session, failure, processApi) {
  if (isExpectedStartupAbort(failure, session.state)) failure = null;
  if (failure) {
    throw new Error("Manual browser harness failed: " + errorMessage(failure), {
      cause: failure,
    });
  }

  setExitCode(0, session.state.stopSignal, processApi);
  console.log("Isolated browser harness stopped; temporary fixtures removed.");
}

function isExpectedStartupAbort(failure, state) {
  return failure?.name === "AbortError" && Boolean(state.stopSignal);
}

function manualSessionDetails(harness) {
  return {
    url: harness.url,
    origin: harness.origin,
    playwrightSession: "issue43-manual-pw-" + randomUUID().slice(0, 8),
    devtoolsSession: randomUUID(),
    playwrightProfile: path.join(harness.tempRoot, "manual-playwright-profile"),
    devtoolsProfile: path.join(harness.tempRoot, "manual-devtools-profile"),
    note: "Use only the official local CLIs; the fixtures and profile paths are temporary and removed when this server stops.",
  };
}

function printManualHarnessDetails(harness, manualPath) {
  console.log("Isolated synthetic browser harness: " + harness.url);
  console.log("Manual session and profile details: " + manualPath);
  console.log(
    "Stop this command with Ctrl-C to close Vite/API and remove temporary JSONL/SQLite fixtures.",
  );
}
