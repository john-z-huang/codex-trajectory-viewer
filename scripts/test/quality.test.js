import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { collectQualityFiles, runQuality } from "../quality.js";

const exec = promisify(execFile);
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctv-quality-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (args) => exec("git", ["-C", root, ...args]);
  await git(["init", "--quiet"]);
  await writeFile(path.join(root, "tracked.js"), 'const value = "original";\n');
  await writeFile(
    path.join(root, "untouched.js"),
    'const untouched = "original";\n',
  );
  await git(["add", "--", "tracked.js", "untouched.js"]);
  // The commit and identity exist only in this synthetic temporary repository.
  await git([
    "-c",
    "user.name=Synthetic",
    "-c",
    "user.email=synthetic@example.invalid",
    "-c",
    "commit.gpgSign=false",
    "commit",
    "--quiet",
    "--no-verify",
    "-m",
    "synthetic fixture",
  ]);
  return { root, git };
}

test("质量入口收集暂存/未暂存/未跟踪文件，保留含空格文件名并排除源数据与产物", async (t) => {
  const { root, git } = await fixture(t);
  await writeFile(path.join(root, "tracked.js"), "const value = 'staged';\n");
  await git(["add", "--", "tracked.js"]);
  // Reversing the worktree must not lose the still-staged path.
  await writeFile(path.join(root, "tracked.js"), 'const value = "original";\n');
  await writeFile(path.join(root, "new file.js"), "const next=1\n");
  await writeFile(path.join(root, "synthetic.jsonl"), '{"untouched":true}\n');
  for (const folder of [
    "node_modules",
    "dist",
    "server-dist",
    "host-dist",
    ".serena",
    ".browser-artifacts",
  ]) {
    await mkdir(path.join(root, folder));
    await writeFile(
      path.join(root, folder, "excluded.js"),
      "const ignored=1\n",
    );
  }
  assert.deepEqual(await collectQualityFiles({ root }), [
    "new file.js",
    "tracked.js",
  ]);
  assert.deepEqual(await collectQualityFiles({ all: true, root }), [
    "new file.js",
    "tracked.js",
    "untouched.js",
  ]);
});

test("format:check失败返回非零，format只写改动范围且保留源JSONL原文", async (t) => {
  const { root } = await fixture(t);
  const changed = path.join(root, "new file.js"),
    untouched = path.join(root, "untouched.js"),
    source = path.join(root, "source.jsonl");
  await writeFile(changed, "const next='value'\n");
  await writeFile(source, '{"doNotFormat": true}\n');
  const original = await readFile(untouched, "utf8");
  assert.equal(await runQuality("format:check", { root }), 1);
  assert.equal(await runQuality("format", { root }), 0);
  assert.equal(await readFile(changed, "utf8"), 'const next = "value";\n');
  assert.equal(await readFile(untouched, "utf8"), original);
  assert.equal(await readFile(source, "utf8"), '{"doNotFormat": true}\n');
  assert.equal(await runQuality("format:check", { root }), 0);
  await writeFile(changed, "export const = ;\n");
  await assert.rejects(
    runQuality("format:check", { root }),
    /Unexpected token/,
  );
});
