/**
 * 使用隔离合成数据验证 analysis conversation filters 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { parseTypeFilters } from "../../../server-dist/analysis/conversation/index.js";
/**
 * 验证类型树展开、空include、exclude优先及未知键验证。
 */
test("类型树展开、空include、exclude优先及未知键验证", async () => {
  /**
   * 将包含和排除类型编码为查询参数，验证公开筛选解析规则。
   */
  const parse = (include, exclude, source = "jsonl") =>
    parseTypeFilters(
      new URL(
        "http://127.0.0.1/?" +
          new URLSearchParams({
            ...(include === undefined
              ? {}
              : { includeTypes: JSON.stringify(include) }),
            ...(exclude === undefined
              ? {}
              : { excludeTypes: JSON.stringify(exclude) }),
          }),
      ),
      source,
    );
  assert.equal(parse(undefined, undefined), undefined);
  assert.deepEqual(
    [...parse(["event/lifecycle"], ["event/turn-start"]).effective],
    ["event/item-completed"],
  );
  assert.equal(
    parse(["event/context"], []).effective.has("event/world-state"),
    true,
  );
  assert.equal(parse([], []).effective.size, 0);
  assert.throws(
    () => parse(Array(65).fill("user"), []),
    (error) => error.code === "invalid_input",
  );
  assert.deepEqual(
    [...parse(["tools"], ["calls"], "sqlite").effective].sort(),
    ["commandExecution", "fileChange", "functionCallOutput"].sort(),
  );
  assert.deepEqual(
    [...parse(["subAgentActivity"], [], "sqlite").effective],
    ["subAgentActivity"],
  );
  assert.equal(
    parse(["user", "user", "user/event"], []).metadata.includeTypes.join(","),
    "user,user/event",
  );
  for (const value of [["unknown"], ["__proto__"], [3], "user", null])
    assert.throws(
      () => parse(value, []),
      (error) => error.code === "invalid_input",
    );
});
