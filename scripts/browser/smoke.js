import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserCommands } from "./cli.js";
import { parseArgs } from "./arguments.js";
import { errorMessage } from "./cleanup.js";
import { serveHarness } from "./manual.js";
import {
  createSignalState,
  installSignalHandlers,
  setExitCode,
} from "./signals.js";
import { runSmoke } from "./smoke-execution.js";

export { assertNetworkOutput, assertNoConsoleErrors } from "./cli-output.js";

function printHelp() {
  console.log(
    "Usage: node scripts/browser/smoke.js [--provider all|playwright|devtools] [--target all|main|logs] [--artifact-dir path] [--serve]",
  );
  console.log(
    "Environment: BROWSER_ARTIFACT_DIR overrides the default .browser-artifacts output directory.",
  );
  console.log(
    "Environment: PLAYWRIGHT_CLI_PATH and CHROME_DEVTOOLS_CLI_PATH override the CLI executable paths; otherwise PATH is used.",
  );
  console.log(
    "Environment: BROWSER_CHROME_PATH overrides the system Chrome executable.",
  );
}

function providersFor(options) {
  return options.provider === "all"
    ? ["playwright", "devtools"]
    : [options.provider];
}

function targetsFor(options) {
  return options.target === "all" ? ["main", "logs"] : [options.target];
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  if (!options || options.help) return;
  if (options.serve) return runManualMode(options);
  await runSmokeBatch(options);
}

function readOptions(argv) {
  try {
    return parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    printHelp();
    process.exitCode = 2;
    return null;
  }
}

async function runManualMode(options) {
  const target = options.target === "all" ? "main" : options.target;
  await serveHarness(options.artifactRoot, target);
}

async function runSmokeBatch(options) {
  const state = createSignalState();
  const removeSignalHandlers = installSignalHandlers(state);
  try {
    const providers = providersFor(options);
    const commands = await resolveBrowserCommands(providers);
    const summary = await runSmokeMatrix({
      options,
      providers,
      commands,
      state,
    });
    printResults(summary.results, summary.failures);
    setExitCode(summary.failures.length, state.stopSignal);
  } finally {
    removeSignalHandlers();
  }
}

async function runSmokeMatrix({ options, providers, commands, state }) {
  const summary = { results: [], failures: [] };
  for (const target of targetsFor(options)) {
    await runTarget({ target, options, providers, commands, state, summary });
  }
  return summary;
}

async function runTarget({
  target,
  options,
  providers,
  commands,
  state,
  summary,
}) {
  for (const provider of providers) {
    if (state.stopSignal) break;
    await recordProviderResult({
      target,
      provider,
      artifactRoot: options.artifactRoot,
      state,
      commands,
      summary,
    });
  }
}

async function recordProviderResult({
  target,
  provider,
  artifactRoot,
  state,
  commands,
  summary,
}) {
  try {
    const result = await runSmoke({
      provider,
      target,
      artifactRoot,
      state,
      commands,
    });
    summary.results.push(result);
  } catch (error) {
    const message = errorMessage(error);
    summary.failures.push(message);
    console.error(message);
  }
}

function printResults(results, failures) {
  console.log(
    JSON.stringify(
      { passed: results.length, failed: failures.length, results, failures },
      null,
      2,
    ),
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}
