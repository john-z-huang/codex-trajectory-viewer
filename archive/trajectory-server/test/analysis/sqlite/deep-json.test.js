/**
 * 使用隔离合成数据验证 analysis sqlite deep-json 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "../fixtures/sparse-fixture.js";
/**
 * 验证深JSON与大字段分页采用流式回退并保留最后type。
 */
test("深JSON与大字段分页采用流式回退并保留最后type", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec("DELETE FROM thread_items");
  const insert = writer.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
  /**
   * 构造合法深层 JSON 文本以覆盖增量解析边界。
   */
  const deep = (depth) => "[".repeat(depth) + "0" + "]".repeat(depth);
  const payloads = [
    '{"deep":' + deep(1100) + ',"type":"agentMessage"}',
    '{"padding":"' +
      "x".repeat(150000) +
      '","deep":' +
      deep(1100) +
      ',"type":"reasoning"}',
    '{"deep":' + deep(15000) + ',"type":"userMessage","type":"mcpToolCall"}',
    '{"deep":' + deep(1100) + ',"type":"reasoning"} broken tail',
  ];
  payloads.forEach((payload, index) =>
    insert.run(
      "filter-thread",
      index + 1,
      "userMessage",
      payload,
      "deep needle " + index,
    ),
  );
  writer.close();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    limit: 5,
    maxBytes: 65536,
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.deepEqual(
    page.body.rows.map((row) => row.filterType),
    ["agentMessage", "reasoning", "mcpToolCall", "userMessage"],
  );
});
/**
 * 验证15000层合法JSON按最后type筛选原行。
 */
test("15000层合法JSON按最后type筛选原行", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec("DELETE FROM thread_items");
  const insert = writer.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
  /**
   * 构造合法深层 JSON 文本以覆盖增量解析边界。
   */
  const deep = (depth) => "[".repeat(depth) + "0" + "]".repeat(depth);
  const payloads = [
    '{"deep":' + deep(1100) + ',"type":"agentMessage"}',
    '{"padding":"' +
      "x".repeat(150000) +
      '","deep":' +
      deep(1100) +
      ',"type":"reasoning"}',
    '{"deep":' + deep(15000) + ',"type":"userMessage","type":"mcpToolCall"}',
    '{"deep":' + deep(1100) + ',"type":"reasoning"} broken tail',
  ];
  payloads.forEach((payload, index) =>
    insert.run(
      "filter-thread",
      index + 1,
      "userMessage",
      payload,
      "deep needle " + index,
    ),
  );
  writer.close();
  const before = await f.hashes();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const filtered = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    includeTypes: '["calls"]',
  });
  assert.equal(filtered.status, 200);
  assert.deepEqual(
    filtered.body.rows.map((row) => row.rowIndex),
    [3],
  );
  assert.deepEqual(await f.hashes(), before);
});
/**
 * 验证深JSON原文搜索与筛选组合保留来源类型。
 */
test("深JSON原文搜索与筛选组合保留来源类型", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec("DELETE FROM thread_items");
  const insert = writer.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
  /**
   * 构造合法深层 JSON 文本以覆盖增量解析边界。
   */
  const deep = (depth) => "[".repeat(depth) + "0" + "]".repeat(depth);
  const payloads = [
    '{"deep":' + deep(1100) + ',"type":"agentMessage"}',
    '{"padding":"' +
      "x".repeat(150000) +
      '","deep":' +
      deep(1100) +
      ',"type":"reasoning"}',
    '{"deep":' + deep(15000) + ',"type":"userMessage","type":"mcpToolCall"}',
    '{"deep":' + deep(1100) + ',"type":"reasoning"} broken tail',
  ];
  payloads.forEach((payload, index) =>
    insert.run(
      "filter-thread",
      index + 1,
      "userMessage",
      payload,
      "deep needle " + index,
    ),
  );
  writer.close();
  const before = await f.hashes();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const search = await f.get(f.ref, {
    view: "history-search",
    revision,
    q: "deep needle",
    includeTypes: '["reasoning"]',
  });
  assert.equal(search.body.rowIndex, 2);
  assert.equal(search.body.filterType, "reasoning");
  const noFilterSearch = await f.get(f.ref, {
    view: "history-search",
    revision,
    q: "deep needle",
  });
  assert.equal(noFilterSearch.body.filterType, "agentMessage");
  assert.deepEqual(await f.hashes(), before);
});
