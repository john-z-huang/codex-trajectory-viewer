import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { hashes, runNpm } from "./support.js";

const OUTPUT_GROUPS = [
  ["trajectory-server/server-dist"],
  ["trajectory-web/dist"],
  ["log-server/server-dist"],
  ["log-web/dist", "log-web/host-dist"],
  ["trajectory-mcp/dist"],
];

const BUILD_TARGETS = ["server", "web", "log-server", "log-web", "mcp"];

const REQUIRED_OUTPUTS = [
  ["trajectory-server/server-dist/index.js"],
  ["trajectory-web/dist/index.html"],
  ["log-server/server-dist/index.js"],
  ["log-web/dist/index.html", "log-web/host-dist/index.js"],
  ["trajectory-mcp/dist/index.js"],
];

export async function verifyIndependentBuildTargets(checkout, environment) {
  for (
    let targetIndex = 0;
    targetIndex < BUILD_TARGETS.length;
    targetIndex += 1
  ) {
    await verifyBuildTarget(checkout, environment, targetIndex);
  }
}

async function verifyBuildTarget(checkout, environment, targetIndex) {
  const target = BUILD_TARGETS[targetIndex];
  await prepareBuildOutputs(checkout, targetIndex);
  const before = await snapshotOutputGroups(checkout);

  await runNpm({
    args: ["run", "build:" + target],
    cwd: checkout,
    environment,
  });
  await assertRequiredOutputs(checkout, targetIndex);
  await assertSharedBuildOutput(checkout, targetIndex);
  await assertWebAssets(checkout, targetIndex);
  await assertOtherOutputsUnchanged(checkout, before, {
    index: targetIndex,
    name: target,
  });

  console.log("Independent build passed:", target);
}

async function prepareBuildOutputs(checkout, targetIndex) {
  for (let groupIndex = 0; groupIndex < OUTPUT_GROUPS.length; groupIndex += 1) {
    for (const output of OUTPUT_GROUPS[groupIndex]) {
      const outputPath = path.join(checkout, output);
      await rm(outputPath, { recursive: true, force: true });
      if (groupIndex === targetIndex) continue;
      await writeSentinel(outputPath, output);
    }
  }
}

async function writeSentinel(outputPath, output) {
  await mkdir(outputPath, { recursive: true });
  await writeFile(path.join(outputPath, ".isolation-sentinel"), output);
}

async function snapshotOutputGroups(checkout) {
  const snapshots = [];
  for (const group of OUTPUT_GROUPS) {
    const groupHashes = [];
    for (const output of group) {
      groupHashes.push(await hashes(path.join(checkout, output)));
    }
    snapshots.push(groupHashes);
  }
  return snapshots;
}

async function assertRequiredOutputs(checkout, targetIndex) {
  for (const output of REQUIRED_OUTPUTS[targetIndex]) {
    const built = await readFile(path.join(checkout, output));
    assert.ok(built.length > 0, "Missing build output: " + output);
  }
}

async function assertSharedBuildOutput(checkout, targetIndex) {
  if (targetIndex !== 0) return;

  const sourcePath = path.join(checkout, "shared/rollout-preview.ts");
  const source = await readFile(sourcePath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!source) return;

  for (const file of ["rollout-preview.js", "rollout-preview.d.ts"]) {
    const output = await readFile(path.join(checkout, "shared/dist", file));
    assert.ok(output.length > 0, "Missing shared build output: " + file);
  }
}

async function assertWebAssets(checkout, targetIndex) {
  const webOutputs = OUTPUT_GROUPS[targetIndex].filter((output) =>
    /(?:trajectory-web|log-web)\/dist$/.test(output),
  );
  for (const output of webOutputs) {
    await assertWebOutputAssets(checkout, output);
  }
}

async function assertWebOutputAssets(checkout, output) {
  const html = await readFile(
    path.join(checkout, output, "index.html"),
    "utf8",
  );
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)/g)].map(
    (match) => match[1],
  );
  assert.ok(
    assets.some((asset) => asset.endsWith(".js")),
    "Built HTML must reference a JavaScript asset",
  );
  for (const asset of assets) {
    const file = await readFile(path.join(checkout, output, asset));
    assert.ok(file.length > 0, "Missing built web asset: " + asset);
  }
}

async function assertOtherOutputsUnchanged(checkout, before, buildTarget) {
  for (let otherIndex = 0; otherIndex < OUTPUT_GROUPS.length; otherIndex += 1) {
    if (otherIndex === buildTarget.index) continue;
    const after = [];
    for (const output of OUTPUT_GROUPS[otherIndex]) {
      after.push(await hashes(path.join(checkout, output)));
    }
    assert.deepEqual(
      after,
      before[otherIndex],
      buildTarget.name + " changed another application's output",
    );
  }
}
