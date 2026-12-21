import { responses } from "./protocol-responses.js";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const root = fileURLToPath(
  new URL("../packages/codex-app-server-protocol/", import.meta.url),
);
const { version } = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
);
const target = join(root, "src");
const work = mkdtempSync(join(root, ".generate-"));
const home = mkdtempSync(join(tmpdir(), "viewer-codegen-"));
const cli = process.env.CODEX_BIN || "codex";
function run(...args) {
  return execFileSync(cli, args, {
    cwd: home,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: home,
      CODEX_HOME: home,
      CODEX_SQLITE_HOME: home,
    },
  }).trim();
}
try {
  assert.equal(
    run("--version"),
    "codex-cli " + version,
    "请使用与协议包版本匹配的 Codex CLI",
  );
  const next = join(work, "src");
  run("app-server", "generate-ts", "--out", next);
  const list = readdirSync(next, { recursive: true })
    .filter((f) => f.endsWith(".ts"))
    .sort();
  for (const file of [
    "index.ts",
    "ClientRequest.ts",
    "v2/index.ts",
    "v2/Thread.ts",
    "v2/Turn.ts",
    "v2/ThreadItem.ts",
  ])
    assert.ok(list.includes(file), file);
  const mapping = fileURLToPath(
    new URL(
      "../apps/server/server/codex-app-server-protocol-impl/responses.ts",
      import.meta.url,
    ),
  );
  const source = responses(next);
  if (process.argv.includes("--check")) {
    assert.equal(readFileSync(mapping, "utf8"), source);
    assert.deepEqual(
      readdirSync(target, { recursive: true })
        .filter((f) => f.endsWith(".ts"))
        .sort(),
      list,
    );
    for (const file of list)
      assert.ok(
        readFileSync(join(target, file)).equals(readFileSync(join(next, file))),
        file,
      );
  } else {
    const prev = join(work, "previous");
    const staged = join(work, "responses.ts");
    writeFileSync(staged, source);
    if (existsSync(target)) renameSync(target, prev);
    try {
      renameSync(next, target);
      renameSync(staged, mapping);
    } catch (error) {
      if (existsSync(target)) renameSync(target, next);
      if (existsSync(prev)) renameSync(prev, target);
      throw error;
    }
  }
  console.log("Codex CLI", version, "协议文件", list.length);
} finally {
  rmSync(home, { recursive: true, force: true });
  if (!existsSync(join(work, "previous")) || existsSync(target))
    rmSync(work, { recursive: true, force: true });
}
