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
import { verifyMainCompiledRuntime } from "./main-runtime.js";
import { verifyIsolatedPackages } from "./packages.js";
import {
  EXCLUDED_COPY_PATHS,
  assertOrchestrationRoot,
  runPnpm,
} from "./support.js";

export async function runIsolationVerification(projectRoot) {
  const context = await createContext(projectRoot);
  let failure;

  try {
    await prepareCheckout(context);
    context.evidence.targets = await verifyIndependentBuildTargets(
      context.checkout,
      context.environment,
    );
    await verifyMainCompiledRuntime(context);
    await verifyIsolatedPackages(context);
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
    path.join(await realpath(os.tmpdir()), "ctv-workspace-isolation-"),
  );
  const userHome = path.join(tempRoot, "synthetic-user-home");
  // 两种独立部署都通过置顶配置发现模拟 App Server 的线程。
  const config = path.join(userHome, ".config", "codex-trajectory-viewer");
  await mkdir(config, { recursive: true });
  await writeFile(
    path.join(config, "pinned-projects.json"),
    JSON.stringify({ pinnedProjects: ["/synthetic/project"] }),
  );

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
    CODEX_BIN: path.join(
      tempRoot,
      "checkout/apps/server/test/support/fake-codex.js",
    ),
    CODEX_HOME: path.join(tempRoot, "synthetic-codex"),
    CODEX_SQLITE_HOME: path.join(tempRoot, "synthetic-sqlite"),
  };
}

async function prepareCheckout(context) {
  context.checkout = path.join(context.tempRoot, "checkout");
  await cp(context.projectRoot, context.checkout, {
    recursive: true,
    filter: (source) => !EXCLUDED_COPY_PATHS.has(path.basename(source)),
  });
  await assertOrchestrationRoot(context.checkout);

  await runPnpm({
    args: ["install", "--frozen-lockfile"],
    cwd: context.checkout,
    environment: context.environment,
  });
  await assertOrchestrationRoot(context.checkout);
  context.evidence.rootIsOrchestrationOnly = true;
  await assertSharedPackageDependencies(context.checkout);
}

async function assertSharedPackageDependencies(checkout) {
  for (const packageName of ["apps/server", "apps/web"]) {
    const manifest = JSON.parse(
      await readFile(path.join(checkout, packageName, "package.json"), "utf8"),
    );
    assert.equal(
      manifest.dependencies?.["@codex-trajectory/session-preview"],
      "workspace:*",
      packageName + " must declare its shared package dependency",
    );
  }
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
