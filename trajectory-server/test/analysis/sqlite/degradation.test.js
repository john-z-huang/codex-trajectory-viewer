/**
 * 使用隔离合成数据验证 analysis sqlite degradation 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证缺失库和schema漂移不阻断JSONL且源保持只读。
 */
test("缺失库和schema漂移不阻断JSONL且源保持只读", async (t) => {
  const f = await fixture(t);
  const before = await f.hashes();
  await rm(f.dbfile);
  const overview = await f.get(f.ref, { view: "overview" });
  assert.equal(overview.status, 200);
  assert.equal(
    overview.body.sqlite.find((item) => item.table === "thread_items")
      .available,
    false,
  );
  assert.ok(overview.body.rollout.totalLines > 0);
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_items",
        revision: f.version("thread_items"),
      })
    ).status,
    503,
  );
  const drift = new DatabaseSync(f.dbfile);
  drift.exec(
    "CREATE TABLE thread_items(unrelated TEXT); CREATE TABLE thread_turns(unrelated TEXT)",
  );
  drift.close();
  const degraded = await f.get(f.ref, { view: "overview" });
  assert.equal(degraded.status, 200);
  assert.equal(
    degraded.body.sqlite.find((item) => item.table === "thread_items")
      .available,
    false,
  );
  const after = await f.hashes();
  delete before[f.dbfile];
  delete after[f.dbfile];
  assert.deepEqual(after, before);
});
