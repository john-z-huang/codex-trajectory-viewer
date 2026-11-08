import test from "node:test";
import assert from "node:assert/strict";
import {
  createBrowserLogger,
  createLogId,
  safeBrowserError,
} from "../../src/lib/logger.ts";

function captureEvents(t) {
  const events = [];
  const logger = createBrowserLogger({
    fetchImpl: async (_url, { body }) => {
      events.push(...JSON.parse(body).events);
      return { ok: true, status: 200, json: async () => ({ persisted: true }) };
    },
  });
  t.after(() => logger.close());
  return { logger, events };
}

test("计数字段截断小数并封顶，非法状态和非有限值不进入日志", async (t) => {
  const { logger, events } = captureEvents(t);
  logger.log("browser_list_request", {
    status: 200.9,
    duration_ms: 2.9,
    result_count: 1e12,
  });
  logger.log("browser_detail_request", {
    status: 600,
    queue_ms: -1,
    network_ms: Infinity,
    server_ms: NaN,
  });
  assert.equal(await logger.flush(), true);
  assert.equal(events[0].status, 200);
  assert.equal(events[0].duration_ms, 2);
  assert.equal(events[0].result_count, 1_000_000_000);
  assert.equal(events[1].status, undefined);
  assert.equal(events[1].queue_ms, undefined);
  assert.equal(events[1].network_ms, undefined);
  assert.equal(events[1].server_ms, undefined);
});

test("保留字段与上下文的关联 ID 优先级，未知枚举和正文被排除", async (t) => {
  const { logger, events } = captureEvents(t);
  const fieldOperationId = createLogId();
  const contextRequestId = createLogId();
  logger.log(
    "browser_tab",
    {
      operation_id: fieldOperationId,
      action: "PRIVATE_ACTION",
      message: "PRIVATE_BODY",
    },
    { operation_id: createLogId(), request_id: contextRequestId },
  );
  assert.equal(await logger.flush(), true);
  assert.equal(events[0].operation_id, fieldOperationId);
  assert.equal(events[0].request_id, contextRequestId);
  assert.equal(events[0].action, undefined);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_/);
});

test("错误分类只读取允许的 name，不访问 message 或 stack", () => {
  const error = {
    name: "TypeError",
    get message() {
      throw new Error("message must not be read");
    },
    get stack() {
      throw new Error("stack must not be read");
    },
  };
  assert.deepEqual(safeBrowserError(error), { error_type: "TypeError" });
  assert.deepEqual(safeBrowserError({ name: "PrivateError" }), {
    error_type: "UnknownError",
  });
  assert.deepEqual(safeBrowserError(null), { error_type: "UnknownError" });
});
