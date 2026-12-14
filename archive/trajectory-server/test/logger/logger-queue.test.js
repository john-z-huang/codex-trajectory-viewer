import assert from "node:assert/strict";
import { test } from "node:test";
import { createAppLogger } from "../../server-dist/logger.js";
import {
  FIXED_INSTANCE_IDS,
  validUuid,
  memorySink,
  deferred,
  waitFor,
} from "./fixtures/logger-helpers.js";

/**
 * 事件白名单丢弃私有值、非法 ID、默认 debug 和原型名称。
 */
test("事件白名单丢弃私有值、非法 ID、默认 debug 和原型名称", async () => {
  const { records, sink } = memorySink();
  const logger = createAppLogger({
    sink,
    instanceId: FIXED_INSTANCE_IDS,
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => new Date(2026, 9, 30, 12),
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  const secret = "LOG_PRIVACY_SENTINEL_do_not_write";
  logger.emit("request_cancelled", { route: "sessions_list" });
  logger.emit(
    "http_request_terminal",
    {
      route: "sessions_detail",
      status: 200,
      bytes: 10,
      duration_ms: 4,
      outcome: "success",
      classification: "normal",
      body: secret,
      query: secret,
      path: secret,
      session_id: secret,
      title: secret,
      url: secret,
      headers: secret,
      raw_error: secret,
      message: secret,
    },
    {
      operation_id: validUuid,
      request_id: validUuid,
      client_id: secret,
      tab_id: validUuid,
      event_id: secret,
    },
  );
  logger.emit(
    "browser_refresh",
    {
      action: "success",
      outcome: "success",
      duration_ms: 3,
      operation_id: secret,
    },
    { operation_id: secret },
  );
  assert.doesNotThrow(() => logger.emit("__proto__", { body: secret }));
  assert.doesNotThrow(() => logger.emit("constructor", { body: secret }));
  await logger.close();

  assert.equal(
    records.some((record) => record.event === "request_cancelled"),
    false,
    "default info threshold filters debug",
  );
  assert.equal(
    records.some(
      (record) =>
        record.event === "__proto__" || record.event === "constructor",
    ),
    false,
  );
  const request = records.find(
    (record) => record.event === "http_request_terminal",
  );
  assert.ok(request);
  assert.equal(request.operation_id, validUuid);
  assert.equal(request.request_id, validUuid);
  assert.equal(request.tab_id, validUuid);
  assert.equal("client_id" in request, false);
  assert.equal("event_id" in request, false);
  assert.equal("body" in request, false);
  assert.equal("path" in request, false);
  assert.equal("session_id" in request, false);
  assert.equal("title" in request, false);
  assert.equal(
    records.some(
      (record) =>
        record.event === "browser_refresh" && "operation_id" in record,
    ),
    false,
  );
  assert.equal(JSON.stringify(records).includes(secret), false);
  assert.equal(sink.closeCount, 1);
});

/**
 * 有界队列优先丢低优先级，报告健康变化并从写失败恢复。
 */
test("有界队列优先丢低优先级，报告健康变化并从写失败恢复", async () => {
  const entered = deferred();
  const release = deferred();
  const writes = [];
  const { sink } = memorySink(async (record) => {
    writes.push(record.event);
    if (writes.length === 1) {
      entered.resolve();
      await release.promise;
    }
  });
  const logger = createAppLogger({
    sink,
    instanceId: FIXED_INSTANCE_IDS,
    minLevel: "debug",
    maxQueueEvents: 1,
    maxQueueBytes: 4096,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  logger.emit("server_start");
  await entered.promise;
  logger.emit("discovery_complete", { sessions: 4 });
  logger.emit("request_cancelled", { route: "sessions_list" });
  logger.emit("sqlite_source_warning", {
    database: "state_5.sqlite",
    state: "degraded",
    error_code: "sqlite_unavailable",
  });
  assert.equal(logger.status().queued, 1);
  assert.equal(logger.status().dropped, 2);
  assert.equal(logger.status().healthy, false);
  assert.equal(logger.status().lastErrorCode, "queue_full");
  release.resolve();
  await logger.close();
  assert.deepEqual(writes.slice(0, 2), [
    "server_start",
    "sqlite_source_warning",
  ]);
  assert.equal(
    logger.status().healthy,
    true,
    "successful drain restores logger health",
  );

  const byteEntered = deferred();
  const byteRelease = deferred();
  const byteSink = memorySink(async () => {
    byteEntered.resolve();
    await byteRelease.promise;
  });
  const byteLogger = createAppLogger({
    sink: byteSink.sink,
    maxQueueEvents: 100,
    maxQueueBytes: 512,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  byteLogger.emit("server_start");
  await byteEntered.promise;
  for (let index = 0; index < 200; index += 1) byteLogger.emit("server_start");
  assert.ok(
    byteLogger.status().queued < 100,
    "byte limit bounds queued records before the event-count limit is reached",
  );
  assert.ok(byteLogger.status().dropped > 0);
  assert.equal(byteLogger.status().lastErrorCode, "queue_full");
  byteRelease.resolve();
  await byteLogger.close();

  let failed = false;
  const failedWrites = [];
  const recoveredSink = {
    /**
     * 接收本场景的写入记录以验证队列或失败行为。
     */
    async write(record, serialized) {
      if (!failed) {
        failed = true;
        throw new Error("synthetic sink failure");
      }
      failedWrites.push(JSON.parse(serialized));
    },
    /**
     * 执行测试接收器的关闭动作以验证资源回收。
     */
    async close() {},
  };
  const recoveryLogger = createAppLogger({
    sink: recoveredSink,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  recoveryLogger.emit("server_start");
  await waitFor(
    () => recoveryLogger.status().lastErrorCode === "log_write_failed",
    "sink failure did not reach health status",
  );
  assert.equal(recoveryLogger.status().healthy, false);
  recoveryLogger.emit("server_shutdown");
  await waitFor(
    () => failedWrites.some((record) => record.event === "logger_drop_summary"),
    "successful writes did not emit a drop summary",
  );
  await recoveryLogger.close();
  assert.ok(failedWrites.some((record) => record.event === "server_shutdown"));
  assert.ok(
    failedWrites.some((record) => record.event === "logger_drop_summary"),
  );
  assert.equal(recoveryLogger.status().healthy, true);
});

/**
 * 关闭立即拒绝新记录并等待慢接收器收尾。
 */
test("关闭立即拒绝新记录并等待慢接收器收尾", async () => {
  const entered = deferred();
  const release = deferred();
  const writes = [];
  let closeCount = 0;
  const sink = {
    /**
     * 接收本场景的写入记录以验证队列或失败行为。
     */
    async write(record) {
      writes.push(record.event);
      if (writes.length === 1) {
        entered.resolve();
        await release.promise;
      }
    },
    /**
     * 执行测试接收器的关闭动作以验证资源回收。
     */
    async close() {
      closeCount += 1;
    },
  };
  const logger = createAppLogger({
    sink,
    closeTimeoutMs: 500,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  logger.emit("server_start");
  await entered.promise;
  const closing = logger.close(500);
  logger.emit("server_shutdown");
  release.resolve();
  await closing;

  assert.deepEqual(
    writes,
    ["server_start"],
    "records emitted after close begins cannot start a new drain",
  );
  assert.equal(closeCount, 1);
  assert.equal(logger.status().queued, 0);
});
