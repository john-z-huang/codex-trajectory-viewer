import path from "node:path";
import { writeJson } from "./cli.js";
import {
  cleanHarness,
  combineFailures,
  errorMessage,
  includeCleanupFailures,
} from "./cleanup.js";
import { createBrowserHarness } from "./harness.js";
import { runDevtoolsSmoke, runPlaywrightSmoke } from "./providers/index.js";

export async function runSmoke({
  provider,
  target,
  artifactRoot,
  state,
  commands,
}) {
  const harness = await createSmokeHarness({
    artifactRoot,
    target,
    provider,
    state,
  });
  const startedAt = new Date().toISOString();
  const manifestPath = path.join(harness.artifactDir, "summary.json");
  const execution = await executeSmoke({
    harness,
    provider,
    state,
    commands,
    startedAt,
    manifestPath,
  });
  const cleanup = await cleanHarness(harness);
  const failure = includeCleanupFailures(execution.failure, cleanup);
  const manifestError = await writeCompletedManifest({
    harness,
    provider,
    startedAt,
    result: execution.result,
    failure,
    cleanup,
    manifestPath,
  });
  const finalFailure = manifestError
    ? combineFailures(failure, manifestError, "summary write failed")
    : failure;

  if (finalFailure)
    throw smokeFailure(provider, harness.artifactDir, finalFailure);
  console.log(provider + " CLI smoke passed; evidence: " + harness.artifactDir);
  return {
    provider,
    target,
    artifactDir: harness.artifactDir,
    ...execution.result,
  };
}

async function createSmokeHarness({ artifactRoot, target, provider, state }) {
  const startupController = new AbortController();
  state.abortControllers.add(startupController);
  if (state.stopSignal)
    startupController.abort(new Error("Interrupted by " + state.stopSignal));
  try {
    return await createBrowserHarness({
      artifactRoot,
      label: target + "-" + provider,
      target,
      signal: startupController.signal,
    });
  } finally {
    state.abortControllers.delete(startupController);
  }
}

async function executeSmoke({
  harness,
  provider,
  state,
  commands,
  startedAt,
  manifestPath,
}) {
  let result;
  let failure;
  try {
    await writeJson(
      manifestPath,
      runningManifest(harness, provider, startedAt),
    );
    result = await runProviderSmoke(provider, harness, { state, commands });
  } catch (error) {
    failure = error;
  }
  return { result, failure };
}

async function writeCompletedManifest({
  harness,
  provider,
  startedAt,
  result,
  failure,
  cleanup,
  manifestPath,
}) {
  try {
    await writeJson(
      manifestPath,
      completedManifest({
        harness,
        provider,
        startedAt,
        result,
        failure,
        cleanup,
      }),
    );
    return null;
  } catch (error) {
    return error;
  }
}

function runningManifest(harness, provider, startedAt) {
  return {
    runId: harness.runId,
    provider,
    target: harness.target,
    status: "running",
    url: harness.url,
    startedAt,
    fixtures: fixtureDescription(harness.target),
    browserData: "temporary child HOME and isolated profile",
  };
}

function completedManifest({
  harness,
  provider,
  startedAt,
  result,
  failure,
  cleanup,
}) {
  return {
    ...runningManifest(harness, provider, startedAt),
    status: failure ? "failed" : "passed",
    finishedAt: new Date().toISOString(),
    temporaryRootRemoved: cleanup.tempRootRemoved,
    fixturesUnchanged: cleanup.fixturesUnchanged,
    cleanupErrors: cleanup.errors,
    result: result ?? null,
    error: failure ? errorMessage(failure) : null,
    artifactDir: harness.artifactDir,
  };
}

function fixtureDescription(target) {
  return target === "logs"
    ? "synthetic logs under a temporary directory"
    : "synthetic JSONL and SQLite under a temporary directory";
}

function smokeFailure(provider, artifactDir, error) {
  return new Error(
    provider +
      " smoke failed; evidence: " +
      artifactDir +
      " (" +
      errorMessage(error) +
      ")",
    { cause: error },
  );
}

function runProviderSmoke(provider, harness, context) {
  if (provider === "playwright") {
    return runPlaywrightSmoke(harness, {
      state: context.state,
      chromeExecutable: context.commands.chromeExecutable,
      playwrightEntry: context.commands.playwrightEntry,
    });
  }
  return runDevtoolsSmoke(harness, {
    state: context.state,
    chromeExecutable: context.commands.chromeExecutable,
    devtoolsEntry: context.commands.devtoolsEntry,
  });
}
