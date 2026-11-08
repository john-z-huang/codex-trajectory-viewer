import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  UUID_RE,
  SERVER_HTTP_EVENTS,
  makeSandbox,
  captureLogger,
  startServer,
  waitFor,
  fileHash,
  correlatedGet,
  createSessionFixture,
} from "./fixtures/logging-api-helpers.js";

/**
 * 下载断连只产生一条 HTTP 终态记录且不记录轨迹正文。
 */
test("下载断连只产生一条 HTTP 终态记录且不记录轨迹正文", async (t) => {
  const environment = await makeSandbox(t);
  const capture = captureLogger();
  const streamSecret = "LOG_API_STREAM_CONTENT_SENTINEL";
  const rolloutPath = await createSessionFixture(environment.home, {
    id: "LOG_API_STREAM_SESSION",
    title: "stream synthetic title",
    cwd: "/synthetic/stream-project",
    message: "first synthetic message",
    largeMessage: `${streamSecret}${"x".repeat(8 * 1024 * 1024)}`,
  });
  const before = await fileHash(rolloutPath);
  const { base } = await startServer(environment, capture.logger);
  const operationId = randomUUID();
  const list = await correlatedGet(
    base,
    capture.records,
    "/api/sessions",
    operationId,
  );
  const session = list.body[0];
  const window = await correlatedGet(
    base,
    capture.records,
    `/api/sessions/${encodeURIComponent(session.id)}?view=window&line=1`,
    operationId,
  );
  const revision = encodeURIComponent(window.body.rollout.revision);
  const streamResponse = await fetch(
    `${base}/api/sessions/${encodeURIComponent(session.id)}?view=download&revision=${revision}&line=3`,
    {
      headers: { "X-Operation-Id": operationId },
    },
  );
  const requestId = streamResponse.headers.get("x-request-id");
  assert.match(requestId ?? "", UUID_RE);
  const reader = streamResponse.body.getReader();
  const firstChunk = await reader.read();
  assert.equal(firstChunk.done, false);
  await reader.cancel();

  await waitFor(
    () =>
      capture.records.some(
        (record) =>
          SERVER_HTTP_EVENTS.has(record.event) &&
          record.request_id === requestId,
      ),
    "disconnected download did not emit a terminal HTTP record",
  );
  const terminal = capture.records.filter(
    (record) =>
      SERVER_HTTP_EVENTS.has(record.event) && record.request_id === requestId,
  );
  assert.equal(
    terminal.length,
    1,
    "finish/close/error signals must be deduplicated into one terminal record",
  );
  assert.equal(terminal[0].route, "sessions_download");
  assert.equal(terminal[0].operation_id, operationId);
  assert.equal(capture.serialized.join("").includes(streamSecret), false);
  assert.equal(
    await fileHash(rolloutPath),
    before,
    "streaming reads do not modify the rollout",
  );
});
