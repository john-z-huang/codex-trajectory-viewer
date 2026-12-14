import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createAppLogger } from "../../server-dist/logger.js";
import {
  makeSandbox,
  captureLogger,
  startServer,
  browserEvent,
  rawRequest,
  postEvents,
  waitFor,
} from "./fixtures/logging-api-helpers.js";

/**
 * 发现过程仅累计安全跳过分类，不记录路径或原始错误。
 */
test("发现过程仅累计安全跳过分类，不记录路径或原始错误", async (t) => {
  const environment = await makeSandbox(t);
  const { logger, records, serialized } = captureLogger();
  const { base } = await startServer(environment, logger);
  assert.equal(
    (await rawRequest(base, { pathname: "/api/sessions" })).status,
    200,
  );
  await waitFor(
    () => records.some((record) => record.event === "discovery_complete"),
    "missing directory summary",
  );
  const first = records.find((record) => record.event === "discovery_complete");
  assert.equal(first.dirs_skipped, 2);
  assert.equal(first.missing_count, 2);
  assert.equal(first.unsafe_count, 0);
  await writeFile(
    path.join(environment.home, "sessions"),
    "PRIVATE_DISCOVERY_SENTINEL",
  );
  assert.equal(
    (await rawRequest(base, { pathname: "/api/sessions" })).status,
    200,
  );
  await waitFor(
    () =>
      records.filter((record) => record.event === "discovery_complete")
        .length === 2,
    "unsafe directory summary",
  );
  const second = records.filter(
    (record) => record.event === "discovery_complete",
  )[1];
  assert.equal(second.dirs_skipped, 2);
  assert.equal(second.missing_count, 1);
  assert.equal(second.unsafe_count, 1);
  assert.equal(second.permission_count, 0);
  assert.equal(second.io_count, 0);
  assert.doesNotMatch(serialized.join(""), /PRIVATE_DISCOVERY_SENTINEL/);
  assert.equal(serialized.join("").includes(environment.home), false);
});

/**
 * 独立浏览器客户端共同受全局滚动窗口限制。
 */
test("独立浏览器客户端共同受全局滚动窗口限制", async (t) => {
  const environment = await makeSandbox(t);
  let now = 0;
  let written = 0;
  const logger = createAppLogger({
    sink: {
      /**
       * 接收本场景的写入记录以验证队列或失败行为。
       */
      write: async () => {
        written += 1;
      },
    },
    /**
     * 提供用例控制的单调时间以验证限流窗口。
     */
    monotonicNow: () => now,
  });
  const { base } = await startServer(environment, logger);
  for (let client = 0; client < 10; client += 1) {
    const clientId = randomUUID();
    for (let batch = 0; batch < 6; batch += 1) {
      const result = await postEvents(
        base,
        Array.from({ length: 50 }, () => browserEvent({ clientId })),
      );
      assert.equal(result.status, 200);
    }
  }
  assert.equal(written, 3000);
  assert.equal((await postEvents(base, [browserEvent()])).status, 429);
  assert.equal(written, 3000);
  now = 60_001;
  assert.equal((await postEvents(base, [browserEvent()])).status, 200);
  assert.equal(written, 3001);
});

/**
 * 写入尚未完成时重复事件不被提前确认为已持久化。
 */
test("写入尚未完成时重复事件不被提前确认为已持久化", async (t) => {
  const environment = await makeSandbox(t);
  let release;
  let started = false;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const logger = createAppLogger({
    sink: {
      /**
       * 接收本场景的写入记录以验证队列或失败行为。
       */
      write: async () => {
        started = true;
        await pending;
      },
    },
  });
  const { base } = await startServer(environment, logger);
  const event = browserEvent();
  const first = postEvents(base, [event]);
  try {
    await waitFor(() => started, "write starts");
    const duplicate = await postEvents(base, [event]);
    assert.equal(duplicate.status, 429);
    assert.equal(duplicate.json.persisted, false);
  } finally {
    release();
  }
  assert.equal((await first).json.persisted, true);
  const final = await postEvents(base, [event]);
  assert.equal(final.status, 200);
  assert.equal(final.json.duplicate, 1);
});
