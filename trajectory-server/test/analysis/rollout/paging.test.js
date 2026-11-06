/**
 * 使用隔离合成数据验证 analysis rollout paging 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证分页连续返回每个物理行，预算不足的长行保留stub。
 */
test("分页连续返回每个物理行，预算不足的长行保留stub", async (t) => {
  const f = await fixture(t),
    revision = f.overview.rollout.revision;
  const before = await f.hashes();
  let line = 1,
    seen = [],
    oversized = false;
  while (line !== null) {
    const page = await f.get(f.ref, {
      view: "page",
      revision,
      line,
      maxBytes: 2048,
    });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.ok(page.bytes <= 2048);
    assert.equal(page.body.lines[0].lineNumber, line);
    seen.push(...page.body.lines.map((item) => item.lineNumber));
    oversized ||= page.body.lines.some((item) => item.oversized);
    line = page.body.nextLine;
  }
  assert.deepEqual(
    seen,
    Array.from({ length: 68 }, (_, i) => i + 1),
  );
  assert.ok(oversized);
  assert.deepEqual(await f.hashes(), before);
});
