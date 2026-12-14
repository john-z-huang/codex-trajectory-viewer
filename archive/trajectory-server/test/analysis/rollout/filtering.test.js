/**
 * 使用隔离合成数据验证 analysis rollout filtering 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../fixtures/sparse-fixture.js";
/**
 * 验证稀疏筛选跨256物理行空窗口继续直到真实终点。
 */
test("稀疏筛选跨256物理行空窗口继续直到真实终点", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const params = {
    view: "page",
    revision: f.revision,
    includeTypes: '["user"]',
    limit: 1,
  };
  const empty = await f.get(f.ref, params);
  assert.equal(empty.status, 200);
  assert.equal(empty.body.lines.length, 0);
  assert.equal(empty.body.nextLine, 257);
  assert.equal(empty.body.done, false);
  assert.deepEqual(empty.body.scan, {
    scanned: 256,
    scanLimit: 256,
    scanLimited: true,
  });
  const match = await f.get(f.ref, { ...params, line: empty.body.nextLine });
  assert.equal(match.body.lines[0].lineNumber, 300);
  assert.equal(match.body.lines[0].filterType, "user/event");
  assert.equal(match.body.nextLine, 301);
  const end = await f.get(f.ref, { ...params, includeTypes: "[]", line: 513 });
  assert.equal(end.body.done, true);
  assert.equal(end.body.nextLine, null);
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证全文搜索与筛选组合保留恢复位置和oversized命中。
 */
test("全文搜索与筛选组合保留恢复位置和oversized命中", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const search = {
    view: "search",
    revision: f.revision,
    includeTypes: '["user"]',
    q: "needle",
  };
  const first = await f.get(f.ref, search);
  assert.equal(first.body.lineNumber, null);
  assert.equal(first.body.done, false);
  assert.equal(first.body.nextAfterLine, 256);
  const found = await f.get(f.ref, {
    ...search,
    afterLine: first.body.nextAfterLine,
  });
  assert.equal(found.body.lineNumber, 300);
  assert.equal(found.body.filterType, "user/event");
  assert.equal(found.body.nextAfterLine, 300);
  const oversized = await f.get(f.ref, {
    ...search,
    includeTypes: '["oversized"]',
    afterLine: 350,
    q: "needle oversized",
  });
  assert.equal(oversized.body.lineNumber, 400);
  assert.equal(oversized.body.filterType, "oversized");
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证空行损坏行可筛选，无筛选仍从指定物理行开始。
 */
test("空行损坏行可筛选，无筛选仍从指定物理行开始", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const params = {
    view: "page",
    revision: f.revision,
    includeTypes: '["user"]',
    limit: 1,
  };
  const invalid = await f.get(f.ref, {
    ...params,
    includeTypes: '["empty","invalid"]',
    line: 600,
    limit: 32,
  });
  assert.deepEqual(
    invalid.body.lines.map((line) => [line.lineNumber, line.filterType]),
    [
      [620, "empty"],
      [621, "invalid"],
    ],
  );
  const all = await f.get(f.ref, {
    view: "page",
    revision: f.revision,
    line: 295,
  });
  assert.equal(all.body.lines[0].lineNumber, 295);
  assert.equal(all.body.nextLine, 321);
  assert.ok(
    all.body.lines.every((line) => typeof line.filterType === "string"),
  );
  assert.equal(
    (await f.get(f.ref, { ...params, includeTypes: '["typo"]' })).status,
    400,
  );
  assert.deepEqual(await f.hashes(), before);
});
