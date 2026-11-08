import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  makeSandbox,
  captureLogger,
  startServer,
  browserEvent,
  rawRequest,
  postEvents,
} from "./fixtures/logging-api-helpers.js";

/**
 * 日志入口拒绝不安全来源、信封、标识与超大正文。
 */
test("日志入口拒绝不安全来源、信封、标识与超大正文", async (t) => {
  const environment = await makeSandbox(t);
  const capture = captureLogger();
  const { base } = await startServer(environment, capture.logger);
  const clientId = randomUUID();

  const invalidOrigin = await postEvents(base, [browserEvent({ clientId })], {
    origin: "http://attacker.invalid",
  });
  assert.equal(invalidOrigin.status, 403);
  assert.equal(invalidOrigin.json.code, "invalid_origin");

  const invalidHost = await postEvents(base, [browserEvent({ clientId })], {
    host: "attacker.invalid",
  });
  assert.equal(invalidHost.status, 403);
  assert.equal(invalidHost.json.code, "invalid_origin");

  const invalidType = await rawRequest(base, {
    method: "POST",
    pathname: "/api/logs",
    headers: { origin: base, "content-type": "text/plain" },
    body: JSON.stringify({ events: [browserEvent({ clientId })] }),
  });
  assert.equal(invalidType.status, 415);
  assert.equal(invalidType.json.code, "invalid_content_type");

  const invalidJson = await rawRequest(base, {
    method: "POST",
    pathname: "/api/logs",
    headers: { origin: base, "content-type": "application/json" },
    body: "{",
  });
  assert.equal(invalidJson.status, 400);
  assert.equal(invalidJson.json.code, "invalid_json");

  const extraEnvelope = await rawRequest(base, {
    method: "POST",
    pathname: "/api/logs",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({
      events: [browserEvent({ clientId })],
      private: "LOG_API_ENVELOPE_SENTINEL",
    }),
  });
  assert.equal(extraEnvelope.status, 400);
  assert.equal(extraEnvelope.json.code, "invalid_event");

  const unknownField = {
    ...browserEvent({ clientId }),
    title: "LOG_API_FIELD_SENTINEL",
  };
  const invalidFields = await postEvents(base, [unknownField]);
  assert.equal(invalidFields.status, 400);
  assert.equal(invalidFields.json.code, "invalid_event");

  const invalidId = {
    ...browserEvent({ clientId }),
    client_id: "LOG_API_BAD_UUID",
  };
  const invalidIds = await postEvents(base, [invalidId]);
  assert.equal(invalidIds.status, 400);
  assert.equal(invalidIds.json.code, "invalid_event");

  const forgedServerEvent = {
    ...browserEvent({ clientId }),
    event: "server_start",
  };
  const forged = await postEvents(base, [forgedServerEvent]);
  assert.equal(forged.status, 400);
  assert.equal(forged.json.code, "invalid_event");

  const tooMany = await postEvents(
    base,
    Array.from({ length: 51 }, (_, index) =>
      browserEvent({ clientId, sequence: index + 1 }),
    ),
  );
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.json.code, "too_many_events");

  const tooLarge = await rawRequest(base, {
    method: "POST",
    pathname: "/api/logs",
    headers: {
      origin: base,
      "content-type": "application/json",
      "content-length": String(64 * 1024 + 1),
    },
    body: " ".repeat(64 * 1024 + 1),
  });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.json.code, "payload_too_large");

  const chunkedTooLarge = await rawRequest(base, {
    method: "POST",
    pathname: "/api/logs",
    headers: {
      origin: base,
      "content-type": "application/json",
      "transfer-encoding": "chunked",
    },
    chunks: [
      Buffer.from('{"events":['),
      Buffer.alloc(66 * 1024, 0x20),
      Buffer.from("]}"),
    ],
  });
  assert.equal(
    chunkedTooLarge.status,
    413,
    "chunked oversize body gets JSON 413 without Content-Length or socket reset",
  );
  assert.equal(chunkedTooLarge.json.code, "payload_too_large");
  assert.equal(
    capture.records.length,
    0,
    "rejected requests do not persist client records",
  );
});

/**
 * 每客户端滚动窗口最多接收三百条事件。
 */
test("每客户端滚动窗口最多接收三百条事件", async (t) => {
  const environment = await makeSandbox(t);
  const capture = captureLogger();
  const { base } = await startServer(environment, capture.logger);
  const clientId = randomUUID();
  let sequence = 1;
  let accepted = 0;

  for (let batch = 0; batch < 6; batch += 1) {
    const events = Array.from({ length: 50 }, () =>
      browserEvent({ clientId, sequence: sequence++ }),
    );
    const response = await postEvents(base, events);
    assert.equal(response.status, 200);
    assert.equal(response.json.accepted, 50);
    accepted += response.json.accepted;
  }
  const rateLimited = await postEvents(base, [
    browserEvent({ clientId, sequence }),
  ]);
  assert.equal(rateLimited.status, 429);
  assert.deepEqual(rateLimited.json, {
    accepted: 0,
    duplicate: 0,
    rejected: 1,
    persisted: false,
  });
  assert.equal(accepted, 300);
  assert.equal(
    capture.records.filter(
      (record) => record.source === "browser" && record.client_id === clientId,
    ).length,
    300,
  );
});
