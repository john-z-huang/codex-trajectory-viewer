import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { launchAndCheck } from "../isolation/support.js";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctv-isolation-child-"));
  const bin = path.join(root, "bin");
  await mkdir(bin);
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, bin };
}

async function installFakePnpm(bin, body) {
  const command = path.join(bin, "pnpm");
  await writeFile(command, "#!" + process.execPath + "\n" + body);
  await chmod(command, 0o755);
  return command;
}

function childEnvironment(bin, extra = {}) {
  return {
    PATH: bin,
    CHILD_MODE: "running",
    ...extra,
  };
}

test("子进程被信号终止时立即报告未就绪，不重复等待其退出", async (t) => {
  const { root, bin } = await fixture(t);
  await installFakePnpm(
    bin,
    'process.kill(process.pid, "SIGTERM");\nsetInterval(() => {}, 1000);\n',
  );
  const startedAt = Date.now();

  await assert.rejects(
    launchAndCheck({
      cwd: root,
      environment: childEnvironment(bin),
      check: async () => {
        throw new Error("synthetic listener not ready");
      },
    }),
    /Isolated start exited \(SIGTERM\)/,
  );
  assert.ok(
    Date.now() - startedAt < 1500,
    "signal exit must not wait for the startup deadline",
  );
});

test("spawn 失败且没有 pid 时报告原错误，不向非法进程组发送信号", async (t) => {
  const { root, bin } = await fixture(t);
  const startedAt = Date.now();

  await assert.rejects(
    launchAndCheck({
      cwd: root,
      environment: childEnvironment(bin),
      check: async () => {
        throw new Error("synthetic listener not ready");
      },
    }),
    /ENOENT|not found/i,
  );
  assert.ok(
    Date.now() - startedAt < 1500,
    "spawn errors must not wait for the startup deadline",
  );
});

test("已就绪子进程通过其自有进程组停止", async (t) => {
  const { root, bin } = await fixture(t);
  const pidPath = path.join(root, "child.pid");
  await installFakePnpm(
    bin,
    'const fs = require("node:fs");\n' +
      "fs.writeFileSync(process.env.CHILD_PID_FILE, String(process.pid));\n" +
      "setInterval(() => {}, 1000);\n",
  );

  await launchAndCheck({
    cwd: root,
    environment: childEnvironment(bin, { CHILD_PID_FILE: pidPath }),
    check: async () => {
      await waitForFile(pidPath);
    },
  });

  const childPid = Number(await readFile(pidPath, "utf8"));
  assert.throws(() => process.kill(childPid, 0), { code: "ESRCH" });
});

async function waitForFile(filePath) {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    try {
      await readFile(filePath, "utf8");
      return;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Synthetic child did not write its pid");
}
