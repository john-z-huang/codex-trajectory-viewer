/**
 * 使用隔离合成数据验证 analysis sqlite classification 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { sqliteFilterTypeSql } from "../../../server-dist/analysis/conversation/index.js";
/**
 * 验证SQL类型规则保留最后type优先、损坏JSON和超长尾部。
 */
test("SQL类型规则保留最后type优先、损坏JSON和超长尾部", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE thread_items(item_type TEXT,item_json)");
  const insert = db.prepare("INSERT INTO thread_items VALUES(?,?)");
  const cases = [
    [
      "userMessage",
      '{"type":"userMessage","type":"agentMessage"}',
      "agentMessage",
    ],
    ["userMessage", '{"type":"agentMessage","type":""}', "userMessage"],
    ["userMessage", '{"type":"agentMessage","type":null}', "userMessage"],
    ["userMessage", '{"type":"agentMessage","type":"future"}', "other"],
    ["userMessage", '{"type":"\\u0000x"}', "other"],
    ["userMessage", '{"type":"\\u0000"}', "other"],
    [
      "userMessage",
      '{"type":"agentMessage","ty\\u0070e":"reasoning"}',
      "reasoning",
    ],
    ["userMessage", "{broken", "userMessage"],
    ["userMessage", "[]", "userMessage"],
    [
      "unknown",
      '{"padding":"' + "x".repeat(300000) + '","type":"mcpToolCall"}',
      "mcpToolCall",
    ],
  ];
  for (const [row, payload] of cases) insert.run(row, payload);
  try {
    assert.deepEqual(
      db
        .prepare(
          `SELECT ${sqliteFilterTypeSql(["item_type", "item_json"])} AS type FROM thread_items ORDER BY rowid`,
        )
        .all()
        .map((row) => row.type),
      cases.map((item) => item[2]),
    );
  } finally {
    db.close();
  }
});
