import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createAppLogger } from "../../server-dist/logger.js";
import {
  SERVER_HTTP_EVENTS,
  LOGGER_INSTANCE_ID,
  makeSandbox,
  captureLogger,
  startServer,
  browserEvent,
  rawRequest,
  postEvents,
  waitFor,
} from "./fixtures/logging-api-helpers.js";

/**
 * 接收器失败仍保留会话浏览和安全健康接口。
 */
test("接收器失败仍保留会话浏览和安全健康接口", async (t) => {
  const environment = await makeSandbox(t);
  const logger = createAppLogger({
    sink: {
      /**
       * 接收本场景的写入记录以验证队列或失败行为。
       */
      write: async () => {
        throw new Error("PRIVATE_SINK_SENTINEL");
      },
    },
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => {},
  });
  const { base } = await startServer(environment, logger);
  const rejected = await postEvents(base, [browserEvent()]);
  assert.equal(rejected.status, 503);
  assert.equal(rejected.json.persisted, false);
  const listing = await rawRequest(base, { pathname: "/api/sessions" });
  assert.equal(listing.status, 200);
  const health = await rawRequest(base, { pathname: "/api/logs/health" });
  assert.equal(health.json.logging.healthy, false);
  assert.equal(health.json.logging.last_error_code, "log_write_failed");
  assert.doesNotMatch(
    JSON.stringify([rejected.json, health.json]),
    /PRIVATE_SINK_SENTINEL/,
  );
});

/**
 * 真实服务失败只输出一条安全关联的终态诊断。
 */
test("真实服务失败只输出一条安全关联的终态诊断", async (t) => {
  const environment = await makeSandbox(t);
  const { logger, records, serialized } = captureLogger();
  const { base } = await startServer(environment, logger);
  const operationId = randomUUID();
  const response = await rawRequest(base, {
    pathname: "/%PRIVATE_URI_SENTINEL",
    headers: { "x-operation-id": operationId },
  });
  assert.equal(response.status, 500);
  await waitFor(
    () => records.some((record) => record.event === "http_request_failed"),
    "terminal error is written",
  );
  const terminal = records.filter((record) =>
    SERVER_HTTP_EVENTS.has(record.event),
  );
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0].status, 500);
  assert.equal(terminal[0].operation_id, operationId);
  assert.ok(
    records.some(
      (record) =>
        record.event === "request_processing_error" &&
        record.request_id === terminal[0].request_id,
    ),
  );
  assert.doesNotMatch(serialized.join(""), /PRIVATE_URI_SENTINEL/);
});

/**
 * 日志入口仅接收白名单事件一次，健康接口只公开计数。
 */
test("日志入口仅接收白名单事件一次，健康接口只公开计数", async (t) => {
  const environment = await makeSandbox(t);
  const capture = captureLogger();
  const { base } = await startServer(environment, capture.logger);
  const clientId = randomUUID();
  const event = browserEvent({ clientId, eventId: randomUUID() });

  const first = await postEvents(base, [event]);
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, {
    accepted: 1,
    duplicate: 0,
    rejected: 0,
    persisted: true,
  });
  const duplicate = await postEvents(base, [event]);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(duplicate.json, {
    accepted: 0,
    duplicate: 1,
    rejected: 0,
    persisted: true,
  });

  const persisted = capture.records.filter(
    (record) =>
      record.event === "browser_tab" && record.event_id === event.event_id,
  );
  assert.equal(
    persisted.length,
    1,
    "a stable client event ID is persisted once",
  );
  assert.equal(persisted[0].source, "browser");
  assert.equal(persisted[0].instance_id, LOGGER_INSTANCE_ID);
  assert.equal(persisted[0].client_id, clientId);
  assert.equal(persisted[0].operation_id, event.operation_id);
  assert.equal(persisted[0].tab_id, event.tab_id);
  assert.equal(
    Object.hasOwn(persisted[0], "request_id"),
    false,
    "the collector does not invent a client request ID",
  );
  assert.match(
    persisted[0].time,
    /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/,
  );

  const health = await fetch(`${base}/api/logs/health`).then((response) =>
    response.json(),
  );
  assert.deepEqual(Object.keys(health.logging).sort(), [
    "dropped",
    "healthy",
    "last_error_code",
    "queued",
  ]);
  assert.equal(health.logging.healthy, true);
  const healthText = JSON.stringify(health);
  assert.equal(healthText.includes(environment.home), false);
  assert.equal(healthText.includes(environment.base), false);
});
