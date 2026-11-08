import assert from "node:assert/strict";
import { open, unlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { withLogWriteLock } from "../../server-dist/log-lock.js";
import {
  pause,
  paths,
  workerAt,
  emptyCoordination,
  sameIdentity,
} from "./fixtures/log-lock-helpers.js";

/**
 * 回调异常只释放一次锁，正常释放保持空文件 inode。
 */
test("回调异常只释放一次锁，正常释放保持空文件 inode", async (t) => {
  const fixture = await paths(t);
  const failure = new Error("synthetic callback failure");
  let calls = 0;
  let identity;
  await assert.rejects(
    withLogWriteLock(fixture.root, 1000, async () => {
      calls += 1;
      identity = await emptyCoordination(fixture.root);
      throw failure;
    }),
    (error) => error === failure,
  );
  await withLogWriteLock(fixture.root, 1000, async () => {
    calls += 1;
  });
  await withLogWriteLock(fixture.root, 1000, async () => {
    calls += 1;
  });
  assert.equal(calls, 3, "an exception must not replay the protected callback");
  sameIdentity(identity, await emptyCoordination(fixture.root));
});

/**
 * 同进程并发与外部进程共享同一临界区。
 */
test("同进程并发与外部进程共享同一临界区", async (t) => {
  const fixture = await paths(t);
  const marker = path.join(fixture.root, ".test-critical-section");
  let active = 0;
  let calls = 0;
  let releaseFirst;
  let firstEntered;
  const entered = new Promise((resolve) => {
    firstEntered = resolve;
  });
  const first = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  fixture.releaseCallbacks.push(releaseFirst);
  /**
   * 执行本用例受日志锁保护的临界区动作。
   */
  const work = async (hold) => {
    active += 1;
    assert.equal(active, 1);
    const handle = await open(marker, "wx", 0o600);
    await handle.close();
    try {
      calls += 1;
      await emptyCoordination(fixture.root);
      if (hold) {
        firstEntered();
        await first;
      } else await pause(30);
    } finally {
      await unlink(marker);
      active -= 1;
    }
  };
  const initial = withLogWriteLock(fixture.root, 5000, () => work(true));
  await Promise.race([
    entered,
    initial.then(() => {
      throw new Error("The initial callback never entered");
    }),
  ]);
  const queued = [
    withLogWriteLock(fixture.root, 5000, () => work(false)),
    withLogWriteLock(fixture.root + path.sep + ".", 5000, () => work(false)),
  ];
  const external = workerAt(fixture, { probe: true });
  external.child.on("message", (message) => {
    if (message.event === "entered") external.release();
  });
  await external.wait("attempting");
  assert.equal(calls, 1);
  releaseFirst();
  await Promise.all([initial, ...queued, external.wait("done")]);
  assert.equal((await external.closed).code, 0);
  assert.equal(calls, 3);
  assert.equal(active, 0);
  await emptyCoordination(fixture.root);
});

/**
 * 同进程排队超时不释放持有者的锁或阻塞后续等待者。
 */
test("同进程排队超时不释放持有者的锁或阻塞后续等待者", async (t) => {
  const fixture = await paths(t);
  let releaseOwner;
  let ownerEntered;
  let ownerActive = false;
  const entered = new Promise((resolve) => {
    ownerEntered = resolve;
  });
  const released = new Promise((resolve) => {
    releaseOwner = resolve;
  });
  fixture.releaseCallbacks.push(releaseOwner);
  const owner = withLogWriteLock(fixture.root, 1000, async () => {
    ownerActive = true;
    ownerEntered();
    await released;
    ownerActive = false;
  });
  await Promise.race([
    entered,
    owner.then(() => {
      throw new Error("The queue owner never entered");
    }),
  ]);
  let timedOutCalls = 0;
  await assert.rejects(
    withLogWriteLock(fixture.root, 80, async () => {
      timedOutCalls += 1;
    }),
  );
  assert.equal(timedOutCalls, 0);
  assert.equal(ownerActive, true);
  let laterCalls = 0;
  const later = withLogWriteLock(fixture.root, 1500, async () => {
    assert.equal(
      ownerActive,
      false,
      "a timed-out waiter must not expose the owner's critical section",
    );
    laterCalls += 1;
  });
  await pause(60);
  assert.equal(ownerActive, true);
  assert.equal(
    laterCalls,
    0,
    "a later waiter must keep waiting for the original owner",
  );
  await emptyCoordination(fixture.root);
  releaseOwner();
  await Promise.all([owner, later]);
  assert.equal(timedOutCalls, 0);
  assert.equal(
    laterCalls,
    1,
    "the timed-out waiter must not leave the queue permanently blocked",
  );
  await emptyCoordination(fixture.root);
});

/**
 * 业务回调中的 SQLITE_BUSY 原样传播且不重做受保护操作。
 */
test("业务回调中的 SQLITE_BUSY 原样传播且不重做受保护操作", async (t) => {
  const fixture = await paths(t);
  const failure = Object.assign(new Error("synthetic callback busy error"), {
    code: "SQLITE_BUSY",
    errcode: 5,
  });
  let calls = 0;
  await assert.rejects(
    withLogWriteLock(fixture.root, 200, async () => {
      calls += 1;
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.equal(calls, 1);
  await withLogWriteLock(fixture.root, 1000, async () => {
    calls += 1;
  });
  assert.equal(calls, 2);
  await emptyCoordination(fixture.root);
});
