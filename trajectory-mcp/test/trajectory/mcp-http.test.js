import assert from "node:assert/strict";
import test from "node:test";
import { TrajectoryApiClient } from "../../dist/api-client.js";
import { createHttpFixture } from "./fixtures/mcp-client.js";
import { sessionRef, sqliteRevision, summary } from "./fixtures/mcp-records.js";
test("HTTP 基础 URL 拒绝远程地址、凭据、路径和非法端口", () => {
  for (const base of [
    "https://example.com",
    "http://user@127.0.0.1:4317",
    "http://127.0.0.1:4317/api",
    "http://127.0.0.1:4317/../api/..",
    "http://127.0.0.1:70000",
  ]) {
    assert.throws(() => new TrajectoryApiClient({ baseUrl: base }), {
      code: "invalid_server_url",
    });
  }
});
test("POST 查询拒绝重定向，且不会跟随到其他来源", async (t) => {
  const fixture = await createHttpFixture(t, "redirect");
  const { baseUrl } = fixture;
  const longQuery = { cwd: "中".repeat(1500), maxBytes: 2048 };
  const redirectRequestIndex = fixture.requests.length;
  await assert.rejects(
    () =>
      new TrajectoryApiClient({ baseUrl, timeoutMs: 1000 }).listSessions(
        longQuery,
      ),
    { code: "redirect_rejected" },
  );
  assert.equal(fixture.requests[redirectRequestIndex].method, "POST");
});
test("POST 查询预算错误保留 budget_too_small 错误码", async (t) => {
  const fixture = await createHttpFixture(t, "budget");
  const { baseUrl } = fixture;
  const longQuery = { cwd: "中".repeat(1500), maxBytes: 2048 };
  const budgetRequestIndex = fixture.requests.length;
  await assert.rejects(
    () =>
      new TrajectoryApiClient({ baseUrl, timeoutMs: 1000 }).listSessions(
        longQuery,
      ),
    { code: "budget_too_small" },
  );
  assert.equal(fixture.requests[budgetRequestIndex].method, "POST");
});
test("POST 响应正文持续不完整时，读取按时超时", async (t) => {
  const fixture = await createHttpFixture(t, "partial");
  const { baseUrl } = fixture;
  const longQuery = { cwd: "中".repeat(1500), maxBytes: 2048 };
  const timeoutRequestIndex = fixture.requests.length;
  await assert.rejects(
    () =>
      new TrajectoryApiClient({ baseUrl, timeoutMs: 1000 }).listSessions(
        longQuery,
      ),
    { code: "server_timeout" },
  );
  assert.equal(fixture.requests[timeoutRequestIndex].method, "POST");
});
test("取消 POST 正文读取会中断尚未完成的响应", async (t) => {
  const fixture = await createHttpFixture(t, "partial");
  const { baseUrl } = fixture;
  const longQuery = { cwd: "中".repeat(1500), maxBytes: 2048 };
  const controller = new AbortController();
  const cancelRequestIndex = fixture.requests.length;
  const pending = new TrajectoryApiClient({
    baseUrl,
    timeoutMs: 5000,
  }).listSessions(longQuery, controller.signal);
  setTimeout(() => controller.abort(), 40);
  await assert.rejects(pending, { code: "request_cancelled" });
  assert.equal(fixture.requests[cancelRequestIndex].method, "POST");
});
test("超过上限的 POST 正文在发送任何 HTTP 请求前被拒绝", async () => {
  const baseUrl = "http://127.0.0.1:4317";
  let requests = 0;
  const client = new TrajectoryApiClient({
    baseUrl,
    fetcher: async () => {
      requests += 1;
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  await assert.rejects(
    () =>
      client.sqliteValue(
        sessionRef,
        "thread_items",
        sqliteRevision,
        "row-ref-1",
        "😀".repeat(140000),
        0,
        2048,
      ),
    { code: "request_too_large" },
  );
  assert.equal(requests, 0);
});
test("HTTP 读取遵守有限并发上限和有界等待队列", async () => {
  const baseUrl = "http://127.0.0.1:4317";
  let active = 0;
  let peak = 0;
  const releaseWaiters = [];
  const fetcher = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => releaseWaiters.push(resolve));
    active -= 1;
    return new Response(
      JSON.stringify({ sessions: [summary], total: 1, nextCursor: null }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const client = new TrajectoryApiClient({
    baseUrl,
    timeoutMs: 5000,
    fetcher,
    maxConcurrent: 2,
    maxQueue: 1,
  });
  const first = client.listSessions({ maxBytes: 2048 });
  const second = client.listSessions({ maxBytes: 2048 });
  const third = client.listSessions({ maxBytes: 2048 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peak, 2);
  await assert.rejects(client.listSessions({ maxBytes: 2048 }), {
    code: "server_busy",
  });
  releaseWaiters.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  while (releaseWaiters.length > 0) releaseWaiters.shift()();
  await Promise.all([first, second, third]);
  assert.equal(peak, 2);
});
