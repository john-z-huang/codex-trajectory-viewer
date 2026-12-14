/**
 * 使用隔离合成数据验证 analysis conversation projection 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { jsonlFilterType } from "../../../server-dist/analysis/conversation/index.js";
/**
 * 验证JSONL分类保留keyed顺序、primitive、空行和结构限制。
 */
test("JSONL分类保留keyed顺序、primitive、空行和结构限制", async () => {
  /**
   * 提取合成记录的分类结果以供类型断言。
   */
  const type = (raw) =>
    jsonlFilterType({
      lineNumber: 1,
      raw,
      byteLength: Buffer.byteLength(raw),
      oversized: false,
    });
  assert.equal(type("null"), "event/other");
  assert.equal(type("[]"), "event/other");
  assert.equal(type(""), "empty");
  assert.equal(type(" "), "invalid");
  assert.equal(
    type('{"type":"event_msg","payload":{"turn_id":"t","user_message":{}}}'),
    "event/other",
  );
  assert.equal(
    type('{"type":"event_msg","payload":{"user_message":{},"turn_id":"t"}}'),
    "user/event",
  );
  assert.equal(
    type(
      JSON.stringify({
        type: "response_item",
        payload: { type: "function_call", name: {} },
      }),
    ),
    "oversized",
  );
  let nested = {};
  for (let i = 0; i < 40; i += 1) nested = { nested };
  assert.equal(
    type(JSON.stringify({ type: "event_msg", payload: nested })),
    "oversized",
  );
});
