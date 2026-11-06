import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const digest = async (file) => createHash("sha256").update(await readFile(file)).digest("hex");

test("an occupied log API port reports its address without disturbing the existing listener or sources", { timeout: 15_000 }, async (t) => {
  const base = await mkdtemp(path.join(await realpath(os.tmpdir()), "ctv-log-startup-test-"));
  const home = path.join(base, "user-home");
  const codexHome = path.join(base, "codex-home");
  const sqliteHome = path.join(base, "sqlite-home");
  const logRoot = path.join(base, "logs");
  const sessions = path.join(codexHome, "sessions");
  const day = path.join(logRoot, "2026-10-30");
  let requests = 0;
  const occupied = createServer((_request, response) => { requests += 1; response.end("original listener"); });
  let child;
  let closed;
  let childClosed = false;
  t.after(async () => {
    if (child && !childClosed) { child.kill("SIGKILL"); await closed; }
    await new Promise((resolve) => { occupied.close(resolve); occupied.closeAllConnections(); });
    await rm(base, { recursive: true, force: true });
  });
  for (const directory of [home, sessions, sqliteHome, day]) await mkdir(directory, { recursive: true, mode: 0o700 });
  const sourceFiles = [
    path.join(sessions, "synthetic.jsonl"),
    path.join(sqliteHome, "state_5.sqlite"),
    path.join(day, "server-" + "1".repeat(32) + "-1.jsonl"),
  ];
  await Promise.all([
    writeFile(sourceFiles[0], JSON.stringify({ type: "session_meta", payload: { id: "synthetic" } }) + "\n", { mode: 0o600 }),
    writeFile(sourceFiles[1], "synthetic source marker", { mode: 0o600 }),
    writeFile(sourceFiles[2], JSON.stringify({ schema_version: 1, event: "synthetic" }) + "\n", { mode: 0o600 }),
  ]);
  const before = await Promise.all(sourceFiles.map(digest));
  await new Promise((resolve, reject) => { occupied.once("error", reject); occupied.listen(0, "127.0.0.1", resolve); });
  const port = occupied.address().port;
  let stdout = "";
  let stderr = "";
  let spawnError;
  child = spawn(process.execPath, ["server-dist/index.js"], {
    cwd: packageRoot,
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      CODEX_HOME: codexHome,
      CODEX_SQLITE_HOME: sqliteHome,
      CTV_LOG_ROOT: logRoot,
      CTV_LOG_VIEWER_PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  child.once("error", (error) => { spawnError = error; });
  closed = new Promise((resolve) => child.once("close", (code, signal) => { childClosed = true; resolve({ code, signal }); }));
  let timer;
  const result = await Promise.race([
    closed,
    new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error("log API startup did not exit")), 10_000); }),
  ]).finally(() => clearTimeout(timer));

  assert.equal(spawnError, undefined);
  assert.deepEqual(result, { code: 1, signal: null });
  assert.match(stderr, /EADDRINUSE/);
  assert.ok(stderr.includes("127.0.0.1:" + port));
  assert.match(stderr, /请停止原服务/);
  assert.equal(stderr.includes(base), false);
  assert.equal(stdout.includes("listening on"), false);
  assert.equal(occupied.listening, true);
  assert.equal(occupied.address().port, port);
  assert.equal(requests, 0);
  assert.deepEqual(await Promise.all(sourceFiles.map(digest)), before);
});
