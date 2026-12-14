import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LOG_LOCK_FILE } from "../../../server-dist/log-lock.js";

export const lockModule = new URL(
  "../../../server-dist/log-lock.js",
  import.meta.url,
).href;

export const sidecars = ["-journal", "-wal", "-shm"];

/**
 * 等待本用例指定的短时序窗口。
 */
export const pause = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * 建立本次锁测试的私有目录与文件路径。
 */
export async function paths(t) {
  const base = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-log-lock-test-"),
  );
  const result = {
    base,
    root: path.join(base, "logs"),
    home: path.join(base, "synthetic-codex"),
    sqliteHome: path.join(base, "synthetic-sqlite"),
    userHome: path.join(base, "synthetic-user-home"),
    children: new Set(),
    releaseCallbacks: [],
  };
  for (const directory of [
    result.root,
    result.home,
    result.sqliteHome,
    result.userHome,
  ]) {
    await mkdir(directory, { mode: 0o700 });
  }
  t.after(async () => {
    for (const release of result.releaseCallbacks) release();
    for (const worker of result.children)
      if (!worker.finished) worker.child.kill("SIGKILL");
    await Promise.all([...result.children].map((worker) => worker.closed));
    await rm(base, { recursive: true, force: true });
  });
  return result;
}

/**
 * 启动隔离子进程执行锁竞争场景。
 */
export function workerAt(
  fixture,
  { mode = "hold", probe = false, waitMs = 5000 } = {},
) {
  const source = `
    import { open, unlink } from 'node:fs/promises';
    import path from 'node:path';
    import { LOG_LOCK_FILE, withLogWriteLock } from ${JSON.stringify(lockModule)};
    const root = ${JSON.stringify(fixture.root)};
    const announce = event => process.send({ event });
    function release() {
      return new Promise(resolve => process.once('message', () => resolve()));
    }
    try {
      if (${JSON.stringify(mode)} === 'empty') {
        const handle = await open(path.join(root, LOG_LOCK_FILE), 'wx', 0o600);
        await handle.close();
        const released = release();
        announce('created');
        await released;
      } else {
        announce('attempting');
        await withLogWriteLock(root, ${waitMs}, async () => {
          const marker = path.join(root, '.test-critical-section');
          if (${probe}) {
            const handle = await open(marker, 'wx', 0o600);
            await handle.close();
          }
          try {
            const released = release();
            announce('entered');
            await released;
            announce('leaving');
          } finally {
            if (${probe}) await unlink(marker);
          }
        });
        announce('done');
      }
      process.disconnect();
    } catch (error) {
      process.send({ event: 'failed', code: error?.code, message: error?.message });
      process.exitCode = 1;
      process.disconnect();
    }
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", source], {
    env: {
      ...process.env,
      NODE_OPTIONS: "",
      HOME: fixture.userHome,
      USERPROFILE: fixture.userHome,
      CODEX_HOME: fixture.home,
      CODEX_SQLITE_HOME: fixture.sqliteHome,
      CTV_LOG_ROOT: fixture.root,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const worker = { child, messages: [], output: "", finished: false };
  child.on("message", (message) => worker.messages.push(message));
  child.stdout.on("data", (chunk) => {
    worker.output = (worker.output + chunk).slice(-8000);
  });
  child.stderr.on("data", (chunk) => {
    worker.output = (worker.output + chunk).slice(-8000);
  });
  worker.closed = new Promise((resolve) =>
    child.once("close", (code, signal) => {
      worker.finished = true;
      resolve({ code, signal });
    }),
  );
  worker.wait = (event, timeoutMs = 5000) =>
    new Promise((resolve, reject) => {
      let timer;
      /**
       * 清理本用例创建的子进程和临时资源。
       */
      function clean() {
        clearTimeout(timer);
        child.removeListener("message", inspect);
        child.removeListener("close", ended);
      }
      /**
       * 检查合成协调文件的身份与内容。
       */
      function inspect() {
        const failure = worker.messages.find(
          (message) => message.event === "failed",
        );
        if (failure) {
          clean();
          reject(new Error(JSON.stringify(failure)));
          return;
        }
        const found = worker.messages.find(
          (message) => message.event === event,
        );
        if (found) {
          clean();
          resolve(found);
        }
      }
      /**
       * 等待本次测试子进程退出。
       */
      function ended() {
        clean();
        reject(
          new Error(
            `Worker ended before ${event}: ${JSON.stringify(worker.messages)}\n${worker.output}`,
          ),
        );
      }
      timer = setTimeout(() => {
        clean();
        reject(
          new Error(
            `Timed out waiting for ${event}: ${JSON.stringify(worker.messages)}\n${worker.output}`,
          ),
        );
      }, timeoutMs);
      child.on("message", inspect);
      child.once("close", ended);
      inspect();
      if (
        worker.finished &&
        !worker.messages.some((message) => message.event === event)
      )
        ended();
    });
  worker.release = () => child.send({ event: "release" });
  fixture.children.add(worker);
  return worker;
}

/**
 * 创建空协调文件作为锁恢复场景的起点。
 */
export async function emptyCoordination(root) {
  const file = path.join(root, LOG_LOCK_FILE);
  const info = await lstat(file);
  assert.ok(info.isFile());
  assert.equal(
    info.size,
    0,
    "kernel lock adapter must never populate its coordination file",
  );
  for (const suffix of sidecars)
    await assert.rejects(lstat(file + suffix), { code: "ENOENT" });
  return info;
}

/**
 * 比较合成文件读取前后的稳定身份。
 */
export function sameIdentity(before, after) {
  assert.equal(after.dev, before.dev);
  assert.equal(after.ino, before.ino);
}

/**
 * 记录合成文件状态以检查未知文件未被改写。
 */
export async function snapshot(directory) {
  const result = {};
  for (const name of (await readdir(directory)).sort()) {
    const file = path.join(directory, name);
    const info = await lstat(file);
    result[name] = {
      dev: info.dev,
      ino: info.ino,
      mode: info.mode,
      nlink: info.nlink,
      size: info.size,
      content: info.isSymbolicLink()
        ? await readlink(file)
        : createHash("sha256")
            .update(await readFile(file))
            .digest("hex"),
    };
  }
  return result;
}
