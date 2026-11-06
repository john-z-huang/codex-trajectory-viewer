export async function cleanHarness(harness) {
  try {
    return await harness.cleanup();
  } catch (error) {
    return {
      tempRootRemoved: false,
      fixturesUnchanged: null,
      errors: [errorMessage(error)],
    };
  }
}

export function includeCleanupFailures(failure, cleanup) {
  let combined = failure;
  for (const message of cleanup.errors ?? []) {
    combined = combineFailures(
      combined,
      new Error(message),
      "harness cleanup failed",
    );
  }
  if (!cleanup.tempRootRemoved) {
    combined = combineFailures(
      combined,
      new Error("temporary fixtures/profile directory was not removed"),
      "harness cleanup failed",
    );
  }
  if (cleanup.fixturesUnchanged === false) {
    combined = combineFailures(
      combined,
      new Error("synthetic source files changed during browser validation"),
      "harness cleanup failed",
    );
  }
  return combined;
}

export function combineFailures(primary, secondary, label) {
  if (!primary) return secondary;
  return new Error(
    errorMessage(primary) + "; " + label + ": " + errorMessage(secondary),
    { cause: primary },
  );
}

export function errorMessage(error) {
  return error?.message ?? String(error);
}
