/**
 * 使用隔离合成数据验证 analysis sessions list 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证自然ID歧义和完整cwd筛选的分页绑定筛选条件且源保持只读。
 */
test("自然ID歧义和完整cwd筛选的分页绑定筛选条件且源保持只读", async (t) => {
  const f = await fixture(t);
  const before = await f.hashes();
  const result = await f.get("", { sessionId: "same-natural", limit: 1 });
  assert.equal(result.body.total, 2);
  assert.equal(result.body.sessions.length, 1);
  assert.ok(result.body.nextCursor);
  const next = await f.get("", {
    sessionId: "same-natural",
    limit: 1,
    cursor: result.body.nextCursor,
  });
  assert.equal(next.status, 200);
  assert.equal(next.body.nextCursor, null);
  assert.notEqual(
    next.body.sessions[0].sessionRef,
    result.body.sessions[0].sessionRef,
  );
  assert.equal(
    (await f.get("", { q: "different", cursor: result.body.nextCursor }))
      .status,
    400,
  );
  assert.equal((await f.get("", { archived: "only" })).body.total, 1);
  assert.equal(
    (await f.get("", { cwd: "/synthetic/sqlite-cwd" })).body.total,
    2,
  );
  assert.equal((await f.get("", { cwd: "/synthetic/sqlite" })).body.total, 0);
  assert.equal((await f.get("", { maxBytes: 2047 })).status, 400);
  assert.equal(
    (
      await f.get(Buffer.from("../outside").toString("base64url"), {
        view: "overview",
      })
    ).status,
    404,
  );
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证SQLite完整标题的截断后缀可搜索，过长cwd明确返回413。
 */
test("SQLite完整标题的截断后缀可搜索，过长cwd明确返回413", async (t) => {
  const f = await fixture(t);
  const metadata = new DatabaseSync(path.join(f.sqliteHome, "state_5.sqlite"));
  metadata
    .prepare("UPDATE threads SET title = ?")
    .run("x".repeat(10000) + "hidden-title-suffix");
  metadata.close();
  const match = await f.get("", { q: "hidden-title-suffix" });
  assert.equal(match.status, 200);
  assert.equal(match.body.total, 2);
  assert.ok(match.body.sessions.every((item) => item.title.length <= 256));
  assert.equal((await f.get("", { q: "" })).body.total, 2);
  const huge = new DatabaseSync(path.join(f.sqliteHome, "state_5.sqlite"));
  huge.prepare("UPDATE threads SET cwd = ?").run("/" + "x".repeat(70000));
  huge.close();
  const unavailable = await f.get();
  assert.equal(unavailable.status, 413);
  assert.equal(unavailable.body.code, "budget_too_small");
});
