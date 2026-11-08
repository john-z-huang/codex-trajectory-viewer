import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserLogger } from "../../src/lib/logger.ts";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const accepted = () => ({
  ok: true,
  status: 200,
  json: async () => ({ persisted: true }),
});

function manualTimers() {
  const pending = new Map();
  return {
    pending,
    setTimer(callback, delay) {
      const handle = {};
      pending.set(handle, { callback, delay });
      return handle;
    },
    clearTimer(handle) {
      pending.delete(handle);
    },
  };
}

test("不可重试的 HTTP 400 只发送一次，并记为丢弃", async (t) => {
  const calls = [];
  const logger = createBrowserLogger({
    fetchImpl: async (_url, { body }) => {
      calls.push(body);
      return {
        ok: false,
        status: 400,
        json: async () => ({ persisted: false }),
      };
    },
  });
  t.after(() => logger.close());
  logger.log("browser_copy", { action: "start" });
  assert.equal(await logger.flush(), false);
  assert.equal(calls.length, 1);
  assert.equal(logger.status().queued, 0);
  assert.equal(logger.status().dropped, 1);
});

test("HTTP 429 和 408 重试同一批事件，持久化确认后移除且不记丢弃", async (t) => {
  const bodies = [];
  const statuses = [429, 408, 200];
  const logger = createBrowserLogger({
    setTimer: (callback, delay) =>
      setTimeout(callback, delay < 1000 ? 0 : delay),
    fetchImpl: async (_url, { body }) => {
      bodies.push(body);
      const status = statuses.shift();
      return {
        ok: status === 200,
        status,
        json: async () => ({ persisted: status === 200 }),
      };
    },
  });
  t.after(() => logger.close());
  logger.log("browser_copy", { action: "start" });
  assert.equal(await logger.flush(), true);
  assert.equal(bodies.length, 3);
  assert.equal(bodies[0], bodies[1]);
  assert.equal(bodies[1], bodies[2]);
  assert.equal(logger.status().dropped, 0);
  assert.equal(logger.status().queued, 0);
});

test("关闭重试等待中的日志器会完成 flush，并清理全部定时器", async () => {
  const timers = manualTimers();
  let calls = 0;
  const logger = createBrowserLogger({
    ...timers,
    fetchImpl: async () => {
      calls += 1;
      throw new Error("synthetic network failure");
    },
  });
  logger.log("browser_copy", { action: "start" });
  const pending = logger.flush();
  await tick();
  assert.deepEqual(
    [...timers.pending.values()].map(({ delay }) => delay),
    [200],
  );
  assert.equal(await logger.close(), false);
  assert.equal(await pending, false);
  assert.equal(calls, 1);
  assert.equal(timers.pending.size, 0);
  assert.equal(logger.status().dropped, 1);
  assert.equal(logger.enable(), false);
});

test("关闭等待响应正文的日志器会取消请求，不等待挂起的确认", async () => {
  const timers = manualTimers();
  let signal;
  let readingBody = false;
  const logger = createBrowserLogger({
    ...timers,
    fetchImpl: async (_url, options) => {
      signal = options.signal;
      return {
        ok: true,
        status: 200,
        json: () => {
          readingBody = true;
          return new Promise(() => {});
        },
      };
    },
  });
  logger.log("browser_copy", { action: "start" });
  const pending = logger.flush();
  await tick();
  assert.equal(readingBody, true);
  assert.equal(await logger.close(), false);
  assert.equal(await pending, false);
  assert.equal(signal.aborted, true);
  assert.equal(timers.pending.size, 0);
  assert.equal(logger.status().queued, 0);
  assert.equal(logger.log("browser_copy"), false);
});

test("页面卸载时 Beacon 返回 false 会回退到 keepalive 请求", async (t) => {
  const requests = [];
  const logger = createBrowserLogger({
    sendBeacon: () => false,
    fetchImpl: async (_url, options) => {
      requests.push(options);
      return accepted();
    },
  });
  t.after(() => logger.close());
  logger.log("browser_copy", { action: "start" });
  assert.equal(logger.flushOnPageHide(), false);
  assert.equal(await logger.flush(), true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].keepalive, true);
  assert.equal(logger.status().queued, 0);
});

test("页面卸载时 Beacon 抛错也会回退，重复 flush 复用同一请求", async (t) => {
  const requests = [];
  const logger = createBrowserLogger({
    sendBeacon: () => {
      throw new Error("synthetic beacon failure");
    },
    fetchImpl: async (_url, options) => {
      requests.push(options);
      return accepted();
    },
  });
  t.after(() => logger.close());
  logger.log("browser_copy", { action: "start" });
  assert.equal(logger.flushOnPageHide(), false);
  const first = logger.flush();
  assert.equal(logger.flush(), first);
  assert.equal(await first, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].keepalive, true);
});

test("从公共接口解构的方法仍可独立调用", async (t) => {
  const { log, flush, status, close } = createBrowserLogger({
    fetchImpl: async () => accepted(),
  });
  t.after(close);
  assert.equal(log("browser_copy", { action: "start" }), true);
  assert.equal(await flush(), true);
  assert.equal(status().queued, 0);
});
