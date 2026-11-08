import test from "node:test";
import assert from "node:assert/strict";
import { BrowserLogQueue } from "../../src/lib/logger/queue.ts";

function event(sequence, name = "browser_copy") {
  return {
    event: name,
    event_id: `synthetic-event-${sequence}`,
    client_id: "synthetic-client",
    client_time: "2026-11-08T00:00:00.000Z",
    client_seq: sequence,
  };
}

test("队列满时错误事件淘汰最早的普通事件，保留顺序和字节计数", () => {
  const queue = new BrowserLogQueue();
  for (let sequence = 1; sequence <= 200; sequence += 1)
    queue.enqueue(event(sequence));
  assert.equal(queue.enqueue(event(201, "browser_error")), true);
  assert.equal(queue.status().queued, 200);
  assert.equal(queue.status().dropped, 1);
  assert.equal(queue.batch().events[0].client_seq, 2);
  const remaining = [];
  while (queue.length) {
    const batch = queue.batch();
    remaining.push(...batch.events);
    queue.remove(batch.events);
  }
  assert.equal(remaining.at(-1).event, "browser_error");
  assert.equal(remaining.at(-1).client_seq, 201);
  assert.equal(queue.status().queuedBytes, 0);
});

test("只有错误事件的满队列不会为新事件丢弃已有错误", () => {
  const queue = new BrowserLogQueue();
  for (let sequence = 1; sequence <= 200; sequence += 1)
    queue.enqueue(event(sequence, "browser_error"));
  assert.equal(queue.enqueue(event(201, "browser_error")), false);
  assert.equal(queue.enqueue(event(202)), false);
  assert.equal(queue.status().queued, 200);
  assert.equal(queue.status().dropped, 2);
  assert.equal(queue.batch().events[0].client_seq, 1);
});

test("批次按 UTF-8 字节限额切分，超限事件不进入队列", () => {
  const queue = new BrowserLogQueue();
  const first = { ...event(1), synthetic_text: "文".repeat(11000) };
  const second = { ...event(2), synthetic_text: "文".repeat(11000) };
  assert.equal(queue.enqueue(first), true);
  assert.equal(queue.enqueue(second), true);
  const batch = queue.batch();
  assert.deepEqual(batch.events, [first]);
  assert.ok(Buffer.byteLength(batch.body) <= 64 * 1024);
  assert.equal(
    queue.enqueue({ ...event(3), synthetic_text: "文".repeat(22000) }),
    false,
  );
  assert.equal(queue.status().queued, 2);
  assert.equal(queue.status().dropped, 1);
});
