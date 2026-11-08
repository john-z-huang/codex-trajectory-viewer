import assert from "node:assert/strict";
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
 * 创建空协调文件后遭 SIGKILL 仍保留可复用 inode。
 */
test("创建空协调文件后遭 SIGKILL 仍保留可复用 inode", async (t) => {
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

/**
 * 独占事务中遭 SIGKILL 后等待者继续执行且临界区不重叠。
 */
test("独占事务中遭 SIGKILL 后等待者继续执行且临界区不重叠", async (t) => {
  const fixture = await paths(t);
  const holder = workerAt(fixture);
  await holder.wait("entered");
  const identity = await emptyCoordination(fixture.root);
  const waiters = [
    workerAt(fixture, { probe: true }),
    workerAt(fixture, { probe: true }),
  ];
  await Promise.all(waiters.map((waiter) => waiter.wait("attempting")));
  await pause(40);
  for (const waiter of waiters)
    assert.ok(!waiter.messages.some((message) => message.event === "entered"));
  holder.child.kill("SIGKILL");
  assert.equal((await holder.closed).signal, "SIGKILL");
  const first = await Promise.race(
    waiters.map(async (waiter) => {
      await waiter.wait("entered");
      return waiter;
    }),
  );
  const second = waiters.find((waiter) => waiter !== first);
  await emptyCoordination(fixture.root);
  await pause(40);
  assert.ok(
    !second.messages.some((message) => message.event === "entered"),
    "the other waiter must remain outside the held callback",
  );
  first.release();
  await first.wait("done");
  await second.wait("entered");
  second.release();
  await second.wait("done");
  for (const waiter of waiters) assert.equal((await waiter.closed).code, 0);
  sameIdentity(identity, await emptyCoordination(fixture.root));
});

/**
 * 存活持有者不被抢锁，有限等待不阻塞事件循环。
 */
test("存活持有者不被抢锁，有限等待不阻塞事件循环", async (t) => {
  const fixture = await paths(t);
  const holder = workerAt(fixture);
  await holder.wait("entered");
  let ticks = 0;
  let calls = 0;
  const timer = setInterval(() => {
    ticks += 1;
  }, 10);
  try {
    await assert.rejects(
      withLogWriteLock(fixture.root, 200, async () => {
        calls += 1;
      }),
    );
  } finally {
    clearInterval(timer);
  }
  assert.equal(calls, 0);
  assert.ok(
    ticks >= 3,
    "busy SQLite acquisition must yield instead of synchronously blocking the event loop",
  );
  assert.equal(holder.finished, false);
  await emptyCoordination(fixture.root);
  holder.release();
  await holder.wait("done");
  assert.equal((await holder.closed).code, 0);
});
