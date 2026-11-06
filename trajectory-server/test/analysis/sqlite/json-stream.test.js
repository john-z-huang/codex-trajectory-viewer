/**
 * 使用隔离合成数据验证 analysis sqlite json-stream 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  JSON_STREAM_CHUNK_BYTES,
  JSON_STREAM_MAX_DEPTH,
  readJsonTopType,
} from "../../../server-dist/analysis/sqlite/json/index.js";

/**
 * 以可控块边界执行本用例的 JSON 增量解析。
 */
function parse(source, width = JSON_STREAM_CHUNK_BYTES) {
  const bytes = Buffer.from(source);
  const reads = [];
  const result = readJsonTopType((offset, maximum) => {
    reads.push(maximum);
    return bytes.subarray(offset, offset + Math.min(width, maximum));
  }, bytes.length);
  assert.ok(reads.every((length) => length <= 16 * 1024));
  return result;
}
/**
 * 使用标准 JSON 解析结果作为分类预期依据。
 */
function oracle(source) {
  try {
    const value = JSON.parse(source);
    return {
      valid: true,
      type:
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        typeof value.type === "string" &&
        value.type
          ? value.type
          : null,
    };
  } catch {
    return { valid: false, type: null };
  }
}

/**
 * 验证流式JSON有效结构与末type规则匹配JSON.parse。
 */
test("流式JSON有效结构与末type规则匹配JSON.parse", () => {
  const cases = [
    "",
    " ",
    "null",
    "true",
    "false",
    "0",
    "-0",
    "12.34e-5",
    "1e1000",
    "[]",
    "{}",
    '{"type":"userMessage"}',
    '[{"type":"userMessage"}]',
    '{"type":null}',
    '{"type":12}',
    '{"type":true}',
    '{"type":{}}',
    '{"type":[]}',
    '{"type":""}',
    '{"type":"\\u0000x"}',
    '{"type":"userMessage","type":"agentMessage"}',
    '{"type":"userMessage","ty\\u0070e":"reasoning"}',
    '{"type":"userMessage","type":null}',
    '{"type":"userMessage","other":{"type":"reasoning"}}',
    '{"x":[{},[],false,true,null,-3.45e+6,"text"],"type":"mcpToolCall"}',
  ];
  for (const source of cases)
    for (const width of [1, 3, 7, 16384])
      assert.deepEqual(
        parse(source, width),
        oracle(source),
        `${JSON.stringify(source)} width=${width}`,
      );
});
/**
 * 验证流式JSON坏语法在各分块边界均拒绝。
 */
test("流式JSON坏语法在各分块边界均拒绝", () => {
  const malformed = [
    '{"type":"userMessage"}x',
    '{"type":"userMessage",}',
    '{"type":"userMessage","tail":}',
    '{"type":"userMessage","tail":[1,]}',
    '{"type":"userMessage","tail":true false}',
    '{"type":"userMessage","tail":01}',
    '{"type":"userMessage","tail":-}',
    '{"type":"userMessage","tail":1e}',
    '{"type":"userMessage","tail":1.}',
    '{"type":"userMessage","tail":NaN}',
    '{"type":"userMessage","tail":"\\u000Z"}',
    '{"type":"userMessage","tail":"\\q"}',
    '{"type":"userMessage","tail":"raw\nline"}',
    "[1}",
    '{"key" 1}',
    '{"key":1 "other":2}',
    "truefalse",
    "true,",
    "--1",
    "1e2e3",
    "1..2",
    "[}",
    "{]",
  ];
  for (const source of malformed)
    for (const width of [1, 3, 7, 16384])
      assert.deepEqual(
        parse(source, width),
        oracle(source),
        `${JSON.stringify(source)} width=${width}`,
      );
});

/**
 * 验证转义Unicode/UTF8与重复顶层key跨16KiB分界仍按最后非空字符串type规则。
 */
test("转义Unicode/UTF8与重复顶层key跨16KiB分界仍按最后非空字符串type规则", () => {
  const source =
    '{"padding":"' +
    "😀漢字".repeat(7000) +
    '","ty\\u0070e":"userMessage","type":"mcp\\u0054oolCall","tail":["\\ud800","\\udc00","\\uD83D\\uDE00"]}';
  for (const width of [1, 2, 3, 16384])
    assert.deepEqual(parse(source, width), {
      valid: true,
      type: "mcpToolCall",
    });
  assert.deepEqual(parse(source + "broken tail"), { valid: false, type: null });
});

/**
 * 验证1100及15000层深JSON与大字段不聚合；最后type及坏尾部完整验证。
 */
test("1100及15000层深JSON与大字段不聚合；最后type及坏尾部完整验证", () => {
  for (const depth of [1100, 15000]) {
    const source =
      '{"padding":"' +
      "x".repeat(150000) +
      '","deep":' +
      "[".repeat(depth) +
      "0" +
      "]".repeat(depth) +
      ',"type":"agentMessage"}';
    assert.deepEqual(parse(source), { valid: true, type: "agentMessage" });
    assert.deepEqual(parse(source.slice(0, -1)), { valid: false, type: null });
    assert.deepEqual(parse(source + " trailing"), { valid: false, type: null });
  }
  const giantType = '{"type":"' + "unknown".repeat(100000) + '"}';
  const result = parse(giantType);
  assert.equal(result.valid, true);
  assert.ok(result.type.length < 64);
  assert.notEqual(result.type, "userMessage");
});

/**
 * 验证栈深上限和不完整字段块显式source_unavailable，不静默归错类。
 */
test("栈深上限和不完整字段块显式source_unavailable，不静默归错类", () => {
  const source =
    "[".repeat(JSON_STREAM_MAX_DEPTH + 1) +
    "0" +
    "]".repeat(JSON_STREAM_MAX_DEPTH + 1);
  assert.throws(
    () => parse(source),
    (error) => error.code === "source_unavailable" && error.status === 503,
  );
  assert.throws(
    () => readJsonTopType(() => Buffer.alloc(0), 10),
    (error) => error.code === "source_unavailable",
  );
});
