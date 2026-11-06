import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  verifyClientTypeAssertions,
  verifySharedWatch,
  verifyWireContracts,
} from "./type-pipeline/index.js";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

async function main() {
  const tempRoot = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-type-pipeline-"),
  );
  const compiler = path.join(
    projectRoot,
    "trajectory-web/node_modules/typescript/bin/tsc",
  );
  const clientConfig = path.join(
    projectRoot,
    "trajectory-web/tsconfig.client.json",
  );
  const typeContext = { root: projectRoot, tempRoot, clientConfig, compiler };
  let failure;

  try {
    await verifySharedWatch(projectRoot, tempRoot);
    await verifyWireContracts(typeContext);
    await verifyClientTypeAssertions(typeContext);
    console.log(
      "Type pipeline passed: clean shared JS/declarations, shared watch and Node restart, synthetic HTTP/SQLite/DTO contracts and source hashes, readonly cache views, client type errors return non-zero",
    );
  } catch (error) {
    failure = error;
  }

  try {
    await rm(tempRoot, { recursive: true, force: true });
  } catch (cleanupError) {
    failure = combineFailures(failure, cleanupError);
  }
  if (failure) throw failure;
}

function combineFailures(primary, cleanup) {
  if (!primary) return cleanup;
  return new Error(
    (primary.message ?? String(primary)) +
      "; type pipeline cleanup failed: " +
      (cleanup.message ?? String(cleanup)),
    { cause: primary },
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
