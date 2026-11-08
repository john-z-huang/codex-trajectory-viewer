/**
 * 使用隔离合成数据验证回环端口占用时的启动失败隔离。
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(
  new URL("../../server-dist/index.js", import.meta.url),
);

/**
 * 记录隔离启动测试中的来源哈希。
 */
async function sourceHashes(root, relative = "") {
  const hashes = {};
  for (const item of await readdir(path.join(root, relative), {
    withFileTypes: true,
  })) {
    const name = path.join(relative, item.name);
    if (item.isDirectory())
      Object.assign(hashes, await sourceHashes(root, name));
    else
      hashes[name] = createHash("sha256")
        .update(await readFile(path.join(root, name)))
        .digest("hex");
  }
  return hashes;
}

/**
 * 编译入口遇到回环端口占用时明确失败且不干预既有持有者。
 */
test("编译入口遇到回环端口占用时明确失败且不干预既有持有者", async (t) => {
  const temp = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-server-startup-"),
  );
  const home = path.join(temp, "synthetic-codex");
  const sqliteHome = path.join(temp, "synthetic-sqlite");
  const userHome = path.join(temp, "synthetic-user-home");
  const logRoot = path.join(temp, "synthetic-logs");
  let requests = 0;
  const holder = http.createServer((_request, response) => {
    requests += 1;
    response.end("synthetic existing owner");
  });
  let child;
  let childClosed;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    if (childClosed) await childClosed;
    if (holder.listening) await new Promise((resolve) => holder.close(resolve));
    await rm(temp, { recursive: true, force: true });
  });
  await mkdir(path.join(home, "sessions"), { recursive: true });
  for (const directory of [sqliteHome, userHome, logRoot])
    await mkdir(directory, { mode: 0o700 });
  await writeFile(
    path.join(home, "sessions/synthetic.jsonl"),
    JSON.stringify({
      type: "session_meta",
      payload: {
        id: "synthetic-startup-port-conflict",
        cwd: "/synthetic/project",
      },
    }) + "\n",
  );
  const database = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
  try {
    database.exec(
      "CREATE TABLE threads(id TEXT,title TEXT); INSERT INTO threads VALUES ('synthetic-startup-port-conflict','Synthetic startup');",
    );
  } finally {
    database.close();
  }
  const before = [await sourceHashes(home), await sourceHashes(sqliteHome)];
  await new Promise((resolve, reject) => {
    holder.once("error", reject);
    holder.listen(0, "127.0.0.1", resolve);
  });
  const port = holder.address().port;
  assert.ok(
    port !== 4317 && port !== 5173,
    "the fixture must never occupy the user's usual service ports",
  );
  let stdout = "";
  let stderr = "";
  child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      NODE_OPTIONS: "",
      HOME: userHome,
      USERPROFILE: userHome,
      CODEX_HOME: home,
      CODEX_SQLITE_HOME: sqliteHome,
      CTV_LOG_ROOT: logRoot,
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => {
    stdout = (stdout + chunk).slice(-16000);
  });
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-16000);
  });
  childClosed = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  let timeout;
  try {
    const result = await Promise.race([
      childClosed,
      new Promise((_resolve, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              new Error(`Main entry did not exit after EADDRINUSE\n${stderr}`),
            ),
          5000,
        );
      }),
    ]);
    assert.equal(result.code, 1);
    assert.equal(result.signal, null);
    assert.match(stderr, /EADDRINUSE/);
    assert.ok(stderr.includes(`127.0.0.1:${port}`));
    assert.match(stderr, /停止原服务.*重试/);
    assert.doesNotMatch(stdout, /Codex trajectory viewer listening/);
    assert.equal(holder.listening, true);
    assert.equal(holder.address().port, port);
    assert.equal(
      requests,
      0,
      "startup must not probe or operate the already listening service",
    );
    assert.deepEqual(
      [await sourceHashes(home), await sourceHashes(sqliteHome)],
      before,
    );
  } finally {
    clearTimeout(timeout);
  }
});
