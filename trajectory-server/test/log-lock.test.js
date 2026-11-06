import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod, link, lstat, mkdir, mkdtemp, open, readFile, readdir, readlink,
  realpath, rm, symlink, unlink, writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { LOG_LOCK_FILE, withLogWriteLock } from "../server-dist/log-lock.js";
import { createFileLogger } from "../server-dist/logger.js";

const lockModule = new URL("../server-dist/log-lock.js", import.meta.url).href;
const sidecars = ["-journal", "-wal", "-shm"];
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function paths(t) {
  const base = await mkdtemp(path.join(await realpath(os.tmpdir()), "ctv-log-lock-test-"));
  const result = {
    base,
    root: path.join(base, "logs"),
    home: path.join(base, "synthetic-codex"),
    sqliteHome: path.join(base, "synthetic-sqlite"),
    userHome: path.join(base, "synthetic-user-home"),
    children: new Set(),
    releaseCallbacks: [],
  };
  for (const directory of [result.root, result.home, result.sqliteHome, result.userHome]) {
    await mkdir(directory, { mode: 0o700 });
  }
  t.after(async () => {
    for (const release of result.releaseCallbacks) release();
    for (const worker of result.children) if (!worker.finished) worker.child.kill("SIGKILL");
    await Promise.all([...result.children].map(worker => worker.closed));
    await rm(base, { recursive: true, force: true });
  });
  return result;
}

function workerAt(fixture, { mode = "hold", probe = false, waitMs = 5000 } = {}) {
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
  child.on("message", message => worker.messages.push(message));
  child.stdout.on("data", chunk => { worker.output = (worker.output + chunk).slice(-8000); });
  child.stderr.on("data", chunk => { worker.output = (worker.output + chunk).slice(-8000); });
  worker.closed = new Promise(resolve => child.once("close", (code, signal) => {
    worker.finished = true;
    resolve({ code, signal });
  }));
  worker.wait = (event, timeoutMs = 5000) => new Promise((resolve, reject) => {
    let timer;
    function clean() {
      clearTimeout(timer);
      child.removeListener("message", inspect);
      child.removeListener("close", ended);
    }
    function inspect() {
      const failure = worker.messages.find(message => message.event === "failed");
      if (failure) { clean(); reject(new Error(JSON.stringify(failure))); return; }
      const found = worker.messages.find(message => message.event === event);
      if (found) { clean(); resolve(found); }
    }
    function ended() {
      clean();
      reject(new Error(`Worker ended before ${event}: ${JSON.stringify(worker.messages)}\n${worker.output}`));
    }
    timer = setTimeout(() => {
      clean();
      reject(new Error(`Timed out waiting for ${event}: ${JSON.stringify(worker.messages)}\n${worker.output}`));
    }, timeoutMs);
    child.on("message", inspect);
    child.once("close", ended);
    inspect();
    if (worker.finished && !worker.messages.some(message => message.event === event)) ended();
  });
  worker.release = () => child.send({ event: "release" });
  fixture.children.add(worker);
  return worker;
}

async function emptyCoordination(root) {
  const file = path.join(root, LOG_LOCK_FILE);
  const info = await lstat(file);
  assert.ok(info.isFile());
  assert.equal(info.size, 0, "kernel lock adapter must never populate its coordination file");
  for (const suffix of sidecars) await assert.rejects(lstat(file + suffix), { code: "ENOENT" });
  return info;
}

function sameIdentity(before, after) {
  assert.equal(after.dev, before.dev);
  assert.equal(after.ino, before.ino);
}

async function snapshot(directory) {
  const result = {};
  for (const name of (await readdir(directory)).sort()) {
    const file = path.join(directory, name);
    const info = await lstat(file);
    result[name] = {
      dev: info.dev, ino: info.ino, mode: info.mode, nlink: info.nlink, size: info.size,
      content: info.isSymbolicLink() ? await readlink(file) : createHash("sha256").update(await readFile(file)).digest("hex"),
    };
  }
  return result;
}

test("SIGKILL immediately after creating an empty coordination file leaves a reusable stable inode", async t => {
  const fixture = await paths(t);
  const creator = workerAt(fixture, { mode: "empty" });
  await creator.wait("created");
  const created = await emptyCoordination(fixture.root);
  creator.child.kill("SIGKILL");
  assert.equal((await creator.closed).signal, "SIGKILL");
  let calls = 0;
  await withLogWriteLock(fixture.root, 1000, async () => {
    calls += 1;
    sameIdentity(created, await emptyCoordination(fixture.root));
  });
  assert.equal(calls, 1);
  sameIdentity(created, await emptyCoordination(fixture.root));
});

test("SIGKILL inside BEGIN EXCLUSIVE releases waiting processes without overlapping their callbacks", async t => {
  const fixture = await paths(t);
  const holder = workerAt(fixture);
  await holder.wait("entered");
  const identity = await emptyCoordination(fixture.root);
  const waiters = [workerAt(fixture, { probe: true }), workerAt(fixture, { probe: true })];
  await Promise.all(waiters.map(waiter => waiter.wait("attempting")));
  await pause(40);
  for (const waiter of waiters) assert.ok(!waiter.messages.some(message => message.event === "entered"));
  holder.child.kill("SIGKILL");
  assert.equal((await holder.closed).signal, "SIGKILL");
  const first = await Promise.race(waiters.map(async waiter => { await waiter.wait("entered"); return waiter; }));
  const second = waiters.find(waiter => waiter !== first);
  await emptyCoordination(fixture.root);
  await pause(40);
  assert.ok(!second.messages.some(message => message.event === "entered"), "the other waiter must remain outside the held callback");
  first.release();
  await first.wait("done");
  await second.wait("entered");
  second.release();
  await second.wait("done");
  for (const waiter of waiters) assert.equal((await waiter.closed).code, 0);
  sameIdentity(identity, await emptyCoordination(fixture.root));
});

test("a live holder is never stolen and bounded lock waits keep the event loop responsive", async t => {
  const fixture = await paths(t);
  const holder = workerAt(fixture);
  await holder.wait("entered");
  let ticks = 0;
  let calls = 0;
  const timer = setInterval(() => { ticks += 1; }, 10);
  try {
    await assert.rejects(withLogWriteLock(fixture.root, 200, async () => { calls += 1; }));
  } finally { clearInterval(timer); }
  assert.equal(calls, 0);
  assert.ok(ticks >= 3, "busy SQLite acquisition must yield instead of synchronously blocking the event loop");
  assert.equal(holder.finished, false);
  await emptyCoordination(fixture.root);
  holder.release();
  await holder.wait("done");
  assert.equal((await holder.closed).code, 0);
});

test("callback exceptions release the lock once and normal releases preserve its zero-byte inode", async t => {
  const fixture = await paths(t);
  const failure = new Error("synthetic callback failure");
  let calls = 0;
  let identity;
  await assert.rejects(withLogWriteLock(fixture.root, 1000, async () => {
    calls += 1;
    identity = await emptyCoordination(fixture.root);
    throw failure;
  }), error => error === failure);
  await withLogWriteLock(fixture.root, 1000, async () => { calls += 1; });
  await withLogWriteLock(fixture.root, 1000, async () => { calls += 1; });
  assert.equal(calls, 3, "an exception must not replay the protected callback");
  sameIdentity(identity, await emptyCoordination(fixture.root));
});

test("concurrent same-process invocations and an external process share one critical section", async t => {
  const fixture = await paths(t);
  const marker = path.join(fixture.root, ".test-critical-section");
  let active = 0;
  let calls = 0;
  let releaseFirst;
  let firstEntered;
  const entered = new Promise(resolve => { firstEntered = resolve; });
  const first = new Promise(resolve => { releaseFirst = resolve; });
  fixture.releaseCallbacks.push(releaseFirst);
  const work = async hold => {
    active += 1;
    assert.equal(active, 1);
    const handle = await open(marker, "wx", 0o600);
    await handle.close();
    try {
      calls += 1;
      await emptyCoordination(fixture.root);
      if (hold) { firstEntered(); await first; }
      else await pause(30);
    } finally {
      await unlink(marker);
      active -= 1;
    }
  };
  const initial = withLogWriteLock(fixture.root, 5000, () => work(true));
  await Promise.race([entered, initial.then(() => { throw new Error("The initial callback never entered"); })]);
  const queued = [
    withLogWriteLock(fixture.root, 5000, () => work(false)),
    withLogWriteLock(fixture.root + path.sep + ".", 5000, () => work(false)),
  ];
  const external = workerAt(fixture, { probe: true });
  external.child.on("message", message => { if (message.event === "entered") external.release(); });
  await external.wait("attempting");
  assert.equal(calls, 1);
  releaseFirst();
  await Promise.all([initial, ...queued, external.wait("done")]);
  assert.equal((await external.closed).code, 0);
  assert.equal(calls, 3);
  assert.equal(active, 0);
  await emptyCoordination(fixture.root);
});

test("a timed-out same-process queue waiter cannot release its owner or strand the next waiter", async t => {
  const fixture = await paths(t);
  let releaseOwner;
  let ownerEntered;
  let ownerActive = false;
  const entered = new Promise(resolve => { ownerEntered = resolve; });
  const released = new Promise(resolve => { releaseOwner = resolve; });
  fixture.releaseCallbacks.push(releaseOwner);
  const owner = withLogWriteLock(fixture.root, 1000, async () => {
    ownerActive = true;
    ownerEntered();
    await released;
    ownerActive = false;
  });
  await Promise.race([entered, owner.then(() => { throw new Error("The queue owner never entered"); })]);
  let timedOutCalls = 0;
  await assert.rejects(withLogWriteLock(fixture.root, 80, async () => { timedOutCalls += 1; }));
  assert.equal(timedOutCalls, 0);
  assert.equal(ownerActive, true);
  let laterCalls = 0;
  const later = withLogWriteLock(fixture.root, 1500, async () => {
    assert.equal(ownerActive, false, "a timed-out waiter must not expose the owner's critical section");
    laterCalls += 1;
  });
  await pause(60);
  assert.equal(ownerActive, true);
  assert.equal(laterCalls, 0, "a later waiter must keep waiting for the original owner");
  await emptyCoordination(fixture.root);
  releaseOwner();
  await Promise.all([owner, later]);
  assert.equal(timedOutCalls, 0);
  assert.equal(laterCalls, 1, "the timed-out waiter must not leave the queue permanently blocked");
  await emptyCoordination(fixture.root);
});

test("SQLITE_BUSY-shaped callback exceptions are propagated without retrying protected work", async t => {
  const fixture = await paths(t);
  const failure = Object.assign(new Error("synthetic callback busy error"), { code: "SQLITE_BUSY", errcode: 5 });
  let calls = 0;
  await assert.rejects(withLogWriteLock(fixture.root, 200, async () => {
    calls += 1;
    throw failure;
  }), error => error === failure);
  assert.equal(calls, 1);
  await withLogWriteLock(fixture.root, 1000, async () => { calls += 1; });
  assert.equal(calls, 2);
  await emptyCoordination(fixture.root);
});

test("unsafe coordination entries and every existing SQLite companion are refused without changing sources", async t => {
  for (const suffix of ["", ...sidecars]) {
    for (const variant of ["symlink", "hardlink", "mode", ...(suffix ? ["regular"] : [])]) {
      await t.test(`${suffix || "database"}: ${variant}`, async t => {
        const fixture = await paths(t);
        if (suffix) await withLogWriteLock(fixture.root, 1000, async () => {});
        const artifact = path.join(fixture.root, LOG_LOCK_FILE + suffix);
        const target = path.join(fixture.base, "synthetic-protected-source");
        await writeFile(target, "synthetic protected source must remain unchanged\n", { mode: 0o600 });
        if (variant === "symlink") await symlink(target, artifact);
        else if (variant === "hardlink") await link(target, artifact);
        else {
          await writeFile(artifact, "", { mode: 0o600 });
          if (variant === "mode") await chmod(artifact, 0o644);
        }
        const before = await snapshot(fixture.root);
        const targetInfo = await lstat(target);
        const content = await readFile(target);
        let calls = 0;
        await assert.rejects(withLogWriteLock(fixture.root, 100, async () => { calls += 1; }));
        assert.equal(calls, 0);
        assert.deepEqual(await snapshot(fixture.root), before);
        sameIdentity(targetInfo, await lstat(target));
        assert.deepEqual(await readFile(target), content);
      });
    }
  }
  for (const variant of ["corrupt", "foreign SQLite database"]) {
    await t.test(variant, async t => {
      const fixture = await paths(t);
      const artifact = path.join(fixture.root, LOG_LOCK_FILE);
      if (variant === "corrupt") await writeFile(artifact, "synthetic non-SQLite data", { mode: 0o600 });
      else {
        const database = new DatabaseSync(artifact);
        try { database.exec("CREATE TABLE synthetic_foreign_data(value TEXT); INSERT INTO synthetic_foreign_data VALUES ('preserve');"); }
        finally { database.close(); }
        await chmod(artifact, 0o600);
      }
      const before = await snapshot(fixture.root);
      let calls = 0;
      await assert.rejects(withLogWriteLock(fixture.root, 100, async () => { calls += 1; }));
      assert.equal(calls, 0);
      assert.deepEqual(await snapshot(fixture.root), before);
    });
  }
});

test("file logging ignores legacy .codex-trajectory-viewer.lock contents and preserves its identity", async t => {
  for (const [variant, contents] of [
    ["empty", ""],
    ["live PID metadata", JSON.stringify({ pid: process.pid, instanceId: "abcdef0123456789abcdef0123456789" })],
    ["malformed metadata", "{synthetic malformed legacy metadata\n"],
  ]) {
    await t.test(variant, async t => {
      const fixture = await paths(t);
      const oldLock = path.join(fixture.root, ".codex-trajectory-viewer.lock");
      await writeFile(oldLock, contents, { mode: 0o600 });
      const oldIdentity = await lstat(oldLock);
      const oldContent = await readFile(oldLock);
      const logger = createFileLogger({
        root: fixture.root, home: fixture.home, sqliteHome: fixture.sqliteHome,
        clock: () => new Date(2026, 10, 6, 12),
      });
      logger.emit("server_start");
      await logger.close();
      assert.equal(logger.status().lastErrorCode, null);
      const records = [];
      for (const day of await readdir(fixture.root, { withFileTypes: true })) {
        if (!day.isDirectory()) continue;
        for (const name of await readdir(path.join(fixture.root, day.name))) {
          if (!name.endsWith(".jsonl")) continue;
          const text = await readFile(path.join(fixture.root, day.name, name), "utf8");
          records.push(...text.split("\n").filter(Boolean).map(line => JSON.parse(line)));
        }
      }
      assert.ok(records.some(record => record.event === "server_start"));
      sameIdentity(oldIdentity, await lstat(oldLock));
      assert.deepEqual(await readFile(oldLock), oldContent);
      await emptyCoordination(fixture.root);
    });
  }
});
