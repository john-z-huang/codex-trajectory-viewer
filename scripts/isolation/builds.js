import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { hashes, runPnpm } from "./support.js";

const targets = {
  shared: {
    output: "packages/rollout-preview/dist",
    files: ["rollout-preview.js", "rollout-preview.d.ts"],
  },
  server: { output: "apps/server/server-dist", files: ["index.js"] },
  web: { output: "apps/web/dist", files: ["index.html"] },
};

export async function verifyIndependentBuildTargets(checkout, environment) {
  for (const name of Object.keys(targets)) {
    const expected = name === "server" ? ["shared", "server"] : [name];
    const protectedOutputs = await prepareOutputs(checkout, expected);
    await runPnpm({
      args: ["run", "build:" + name],
      cwd: checkout,
      environment,
    });
    for (const dependency of expected) {
      const { output, files } = targets[dependency];
      for (const file of files) {
        const built = await readFile(path.join(checkout, output, file));
        assert.ok(built.length > 0, "Missing build output: " + file);
      }
    }
    if (name === "web")
      await assertWebOutputAssets(checkout, targets.web.output);
    for (const [directory, before] of protectedOutputs) {
      assert.deepEqual(
        await hashes(directory),
        before,
        name + " changed " + directory,
      );
    }
    console.log("Independent build passed:", name);
  }
  await runPnpm({ args: ["run", "clean"], cwd: checkout, environment });
  for (const { output } of Object.values(targets)) {
    assert.deepEqual(
      await hashes(path.join(checkout, output)),
      {},
      "Unclean output: " + output,
    );
  }
  return Object.keys(targets);
}

// 仅在临时工作区中放置哨兵，检测单独构建时误清理或写入其他包的产物。
async function prepareOutputs(checkout, expected) {
  const protectedOutputs = new Map();
  for (const [name, { output }] of Object.entries(targets)) {
    const directory = path.join(checkout, output);
    await rm(directory, { recursive: true, force: true });
    if (expected.includes(name)) continue;
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, ".isolation-sentinel"), output);
    protectedOutputs.set(directory, await hashes(directory));
  }
  return protectedOutputs;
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
