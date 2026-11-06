/**
 * 使用隔离合成数据验证 analysis rollout search 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证字面搜索命中损坏原文，afterLine不回绕。
 */
test("字面搜索命中损坏原文，afterLine不回绕", async (t) => {
  const f = await fixture(t),
    revision = f.overview.rollout.revision;
  const match = await f.get(f.ref, {
    view: "search",
    revision,
    q: "malformed",
  });
  assert.equal(match.body.lineNumber, 67);
  assert.equal(
    (
      await f.get(f.ref, {
        view: "search",
        revision,
        q: "malformed",
        afterLine: 67,
      })
    ).body.lineNumber,
    null,
  );
});
