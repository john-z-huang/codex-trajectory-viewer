import {
  prepareArtifactDirectory,
  prepareHarnessWorkspace,
  throwIfAborted,
} from "./harness/workspace.js";
import {
  createSyntheticFixtures,
  createSyntheticLogFixture,
} from "./harness/fixtures.js";
import { HarnessLifecycle } from "./harness/lifecycle.js";
import { startTargetServices } from "./harness/runtime.js";

export { PROJECT_ROOT } from "./harness/workspace.js";
export {
  JSONL_BODY,
  SQLITE_BODY,
  LOG_BODY,
  TARGET_SESSION_TITLE,
} from "./harness/fixtures.js";

export async function createBrowserHarness({
  artifactRoot,
  label = "browser",
  target = "main",
  signal,
} = {}) {
  const paths = await prepareHarnessWorkspace({ artifactRoot, label, signal });
  const lifecycle = new HarnessLifecycle(paths.tempRoot);
  const context = { lifecycle, signal, target };
  try {
    await prepareArtifactDirectory(paths, signal);
    context.fixtures = await prepareSources(paths.tempRoot, context);
    const url = await startTargetServices(context);
    return {
      ...paths,
      url,
      target,
      origin: new URL(url).origin,
      fixtures: context.fixtures,
      cleanup: () => lifecycle.cleanup(),
    };
  } catch (error) {
    return lifecycle.failStartup(error);
  }
}

async function prepareSources(tempRoot, context) {
  const { target, signal, lifecycle } = context;
  const fixtures =
    target === "logs"
      ? await createSyntheticLogFixture(tempRoot, signal)
      : await createSyntheticFixtures(tempRoot);
  throwIfAborted(signal);
  await lifecycle.rememberSources(fixtures);
  throwIfAborted(signal);
  return fixtures;
}
