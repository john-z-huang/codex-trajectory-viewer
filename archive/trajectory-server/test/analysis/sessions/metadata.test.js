/**
 * 使用隔离合成数据验证 analysis sessions metadata 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证巨型BLOB元数据在SQL投影内被舍弃并降级到JSONL摘要。
 */
test("巨型BLOB元数据在SQL投影内被舍弃并降级到JSONL摘要", async (t) => {
  const f = await fixture(t);
  const { readAnalysisThreadSummaries } =
    await import("../../../server-dist/analysis/sqlite/index.js");
  const metadata = new DatabaseSync(path.join(f.sqliteHome, "state_5.sqlite"));
  metadata.exec(
    "ALTER TABLE threads ADD COLUMN preview; ALTER TABLE threads ADD COLUMN updated_at; UPDATE threads SET title=zeroblob(2000000), preview=zeroblob(2000000), cwd=zeroblob(2000000), updated_at=zeroblob(2000000)",
  );
  metadata.close();
  const summaries = await readAnalysisThreadSummaries(
    [{ sessionId: "same-natural" }],
    { codexHome: f.home, sqliteHome: f.sqliteHome },
  );
  assert.equal(summaries.get("same-natural").title, null);
  assert.equal(summaries.get("same-natural").cwd, null);
  assert.equal(summaries.get("same-natural").preview, null);
  assert.equal(summaries.get("same-natural").updated_at, null);
  const before = await f.hashes();
  const list = await f.get();
  assert.equal(list.status, 200);
  assert.ok(list.bytes < 2048);
  assert.equal(
    list.body.sessions.find((item) => !item.archived).cwd,
    "/synthetic/project",
  );
  assert.deepEqual(await f.hashes(), before);
});
