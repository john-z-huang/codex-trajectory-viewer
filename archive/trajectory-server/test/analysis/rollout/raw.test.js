/**
 * 使用隔离合成数据验证 analysis rollout raw 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证原始行按UTF8字节和JSON预算分块后完整重构。
 */
test("原始行按UTF8字节和JSON预算分块后完整重构", async (t) => {
  const f = await fixture(t),
    revision = f.overview.rollout.revision;
  let offset = 0,
    reconstructed = "";
  while (true) {
    const chunk = await f.get(f.ref, {
      view: "raw",
      revision,
      line: 4,
      offset,
      maxBytes: 2048,
    });
    assert.equal(chunk.status, 200);
    assert.ok(chunk.bytes <= 2048);
    assert.ok(!chunk.body.raw.includes("�"));
    reconstructed += chunk.body.raw;
    if (chunk.body.done) break;
    assert.ok(chunk.body.nextOffset > offset);
    offset = chunk.body.nextOffset;
  }
  assert.equal(reconstructed, f.raw.split("\n")[3]);
});
