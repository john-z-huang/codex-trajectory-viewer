/**
 * 使用隔离合成数据验证 analysis query 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "./fixtures/api-fixture.js";
import { createPostClient } from "./fixtures/post-client.js";
/**
 * 验证只读POST可续读GET头限制之外的长列名。
 */
test("只读POST可续读GET头限制之外的长列名", async (t) => {
  const f = await fixture(t);
  const base = new URL(f.base).origin;
  const post = createPostClient(base);
  const column = "名".repeat(2000);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(`ALTER TABLE thread_items ADD COLUMN "${column}" TEXT`);
  writer
    .prepare(`UPDATE thread_items SET "${column}" = ?`)
    .run("wide column 😀value");
  writer.close();
  const before = await f.hashes();
  const overview = JSON.parse(
    (await post({ sessionRef: f.ref, params: { view: "overview" } })).text,
  );
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = JSON.parse(
    (
      await post({
        sessionRef: f.ref,
        params: {
          view: "sqlite",
          table: "thread_items",
          revision,
          maxBytes: "65536",
        },
      })
    ).text,
  );
  assert.ok(page.rows[0].fields.some((field) => field.name === column));
  const read = await post({
    sessionRef: f.ref,
    params: {
      view: "sqlite-value",
      table: "thread_items",
      revision,
      rowRef: page.rows[0].rowRef,
      column,
      maxBytes: "65536",
    },
  });
  assert.equal(read.status, 200, read.text);
  assert.equal(JSON.parse(read.text).chunk, "wide column 😀value");
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证POST完整cwd筛选和JSON媒体/长度约束保持一致。
 */
test("POST完整cwd筛选和JSON媒体/长度约束保持一致", async (t) => {
  const f = await fixture(t);
  const base = new URL(f.base).origin;
  const post = createPostClient(base);
  assert.equal(
    JSON.parse((await post({ params: { cwd: "/synthetic/sqlite-cwd" } })).text)
      .total,
    2,
  );
  assert.equal((await post("{bad")).status, 400);
  assert.equal((await post(" ".repeat(512 * 1024 + 1))).status, 413);
  assert.equal(
    (await post({ params: {} }, { type: "text/plain" })).status,
    415,
  );
});
/**
 * 验证POST拒绝不安全结构、未知参数与非白名单路由方法。
 */
test("POST拒绝不安全结构、未知参数与非白名单路由方法", async (t) => {
  const f = await fixture(t);
  const base = new URL(f.base).origin;
  const post = createPostClient(base);
  for (const body of [
    null,
    [],
    {},
    { params: [] },
    { params: { limit: 3 } },
    { params: { path: "/etc/passwd" } },
    { path: "/api/sessions", params: {} },
    { url: "http://example.com", params: {} },
    { sessionRef: "../outside", params: {} },
    {
      params: Object.fromEntries(
        Array.from({ length: 17 }, (_, i) => ["a" + i, "v"]),
      ),
    },
  ])
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  assert.equal(
    (await post({ params: {} }, { route: "/api/mcp/query?path=anything" }))
      .status,
    400,
  );
  assert.equal(
    (await post({ params: {} }, { route: "/api/sessions" })).status,
    405,
  );
  assert.equal((await post({ params: {} }, { method: "PUT" })).status, 405);
  assert.equal((await fetch(base + "/api/mcp/query")).status, 404);
});
/**
 * 验证chunked超限与取消上传后服务仍可读且源不变。
 */
test("分块上传超限与取消上传后服务仍可读且源不变", async (t) => {
  const f = await fixture(t);
  const base = new URL(f.base).origin;
  const before = await f.hashes();
  const { request } = await import("node:http");
  const chunkedStatus = await new Promise((resolve, reject) => {
    const upload = request(
      base + "/api/mcp/query",
      { method: "POST", headers: { "content-type": "application/json" } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    upload.on("error", reject);
    upload.write(" ".repeat(512 * 1024));
    upload.end("x");
  });
  assert.equal(chunkedStatus, 413);
  await new Promise((resolve) => {
    const upload = request(base + "/api/mcp/query", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    upload.on("error", () => resolve());
    upload.write('{"params":');
    upload.destroy();
  });
  assert.equal((await fetch(base + "/api/mcp/sessions")).status, 200);
  assert.deepEqual(await f.hashes(), before);
});
