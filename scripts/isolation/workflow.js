import assert from "node:assert/strict";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { verifyIndependentBuildTargets } from "./builds.js";
import { verifyProductionLogProxy } from "./log-proxy.js";
import { verifyMainCompiledRuntime } from "./main-runtime.js";
import { verifyIsolatedPackages } from "./packages.js";
import {
  EXCLUDED_COPY_PATHS,
  assertOrchestrationRoot,
  hashes,
  runNpm,
} from "./support.js";

export async function runIsolationVerification(projectRoot) {
  const context = await createContext(projectRoot);
  let failure;

  try {
    await prepareCheckout(context);
    await verifyBuildBoundaries(context);
    await verifyMainCompiledRuntime(context);
    await createSyntheticLogFixture(context);
    context.isolatedPaths = await verifyIsolatedPackages(context);
    await verifyProductionLogProxy(context);
    reportResults(context.evidence);
  } catch (error) {
    failure = error;
  }

  try {
    await rm(context.tempRoot, { recursive: true, force: true });
  } catch (cleanupError) {
    failure = combineFailures(failure, cleanupError);
  }
  if (failure) throw failure;
}

async function createContext(projectRoot) {
  const tempRoot = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-issue53-isolation-"),
  );
  const userHome = path.join(tempRoot, "synthetic-user-home");
  await mkdir(userHome);

  const environment = createSyntheticEnvironment(
    projectRoot,
    tempRoot,
    userHome,
  );
  const unitEnvironment = { ...environment };
  delete unitEnvironment.CODEX_HOME;
  delete unitEnvironment.CODEX_SQLITE_HOME;

  return {
    projectRoot,
    tempRoot,
    environment,
    unitEnvironment,
    evidence: {
      targets: [],
      packages: [],
      rootIsOrchestrationOnly: false,
      syntheticSourcesUnchanged: false,
    },
  };
}

function createSyntheticEnvironment(projectRoot, tempRoot, userHome) {
  const pathWithoutCheckoutTools = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((entry) => !entry.startsWith(projectRoot))
    .join(path.delimiter);
  return {
    ...process.env,
    HOME: userHome,
    USERPROFILE: userHome,
    NODE_PATH: "",
    NODE_OPTIONS: "",
    PATH: pathWithoutCheckoutTools,
    CODEX_HOME: path.join(tempRoot, "synthetic-codex"),
    CODEX_SQLITE_HOME: path.join(tempRoot, "synthetic-sqlite"),
    CTV_LOG_ROOT: path.join(tempRoot, "synthetic-logs"),
  };
}

async function prepareCheckout(context) {
  context.checkout = path.join(context.tempRoot, "checkout");
  await cp(context.projectRoot, context.checkout, {
    recursive: true,
    filter: (source) => !EXCLUDED_COPY_PATHS.has(path.basename(source)),
  });
  await assertOrchestrationRoot(context.checkout);

  await runNpm({
    args: ["run", "install:all"],
    cwd: context.checkout,
    environment: context.environment,
  });
  await assertOrchestrationRoot(context.checkout);
  context.evidence.rootIsOrchestrationOnly = true;
  await assertSharedPackageDependencies(context.checkout);
}

async function assertSharedPackageDependencies(checkout) {
  for (const packageName of ["trajectory-server", "trajectory-web"]) {
    const manifest = JSON.parse(
      await readFile(path.join(checkout, packageName, "package.json"), "utf8"),
    );
    assert.equal(
      manifest.dependencies?.["@codex-trajectory/rollout-preview"],
      "file:../shared",
      packageName + " must declare its shared package dependency",
    );
  }
}

async function verifyBuildBoundaries(context) {
  await verifyIndependentBuildTargets(context.checkout, context.environment);
  context.evidence.targets.push(
    "server",
    "web",
    "log-server",
    "log-web",
    "mcp",
  );
}

async function createSyntheticLogFixture(context) {
  const dateDirectory = path.join(
    context.environment.CTV_LOG_ROOT,
    "2026-11-06",
  );
  await mkdir(dateDirectory, { recursive: true });
  context.fixtureName = "server-" + "a".repeat(32) + "-1.jsonl";
  context.fixtureBody =
    JSON.stringify({
      event: "isolation_fixture",
      level: "info",
    }) + "\n";
  await writeFile(
    path.join(dateDirectory, context.fixtureName),
    context.fixtureBody,
  );
  context.initialLogHashes = await hashes(context.environment.CTV_LOG_ROOT);
}

function reportResults(evidence) {
  evidence.syntheticSourcesUnchanged = true;
  console.log(JSON.stringify(evidence, null, 2));
}

function combineFailures(primary, cleanup) {
  if (!primary) return cleanup;
  return new Error(
    errorMessage(primary) +
      "; temporary workspace cleanup failed: " +
      errorMessage(cleanup),
    { cause: primary },
  );
}

function errorMessage(error) {
  return error?.message ?? String(error);
}
