import test from "node:test";
import assert from "node:assert/strict";
import { validateTargetConfig } from "../../manual/mcp-local.js";
const syntheticId = (index) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const identity = (index) => ({
  sessionId: syntheticId(index),
  threadId: syntheticId(index),
});
const validTargets = () => ({ root: identity(1), subagents: [identity(2)] });
const hasCode = (code) => (error) => {
  assert.equal(error.code, code);
  assert.doesNotMatch(String(error.message), /private-value-must-not-appear/);
  return true;
};

test("目标配置接受显式主会话身份及一至十六个子代理", () => {
  assert.doesNotThrow(() => validateTargetConfig(validTargets()));
  assert.doesNotThrow(() =>
    validateTargetConfig({
      root: identity(1),
      subagents: Array.from({ length: 16 }, (_, index) => identity(index + 2)),
    }),
  );
});

test("目标结构拒绝缺失字段、额外属性和非法子代理数量", () => {
  const cases = [
    null,
    [],
    {},
    { root: identity(1) },
    { subagents: [identity(2)] },
    { ...validTargets(), extra: "private-value-must-not-appear" },
    { root: { ...identity(1), extra: true }, subagents: [identity(2)] },
    { root: identity(1), subagents: [{ ...identity(2), extra: true }] },
    { root: identity(1), subagents: [] },
    { root: identity(1), subagents: {} },
    { root: identity(1), subagents: [null] },
    {
      root: identity(1),
      subagents: Array.from({ length: 17 }, (_, index) => identity(index + 2)),
    },
  ];
  for (const value of cases)
    assert.throws(
      () => validateTargetConfig(value),
      hasCode("invalid_targets"),
    );
});

test("每个目标均要求两个字符串 UUID 身份", () => {
  const cases = [
    { root: { sessionId: syntheticId(1) }, subagents: [identity(2)] },
    { root: identity(1), subagents: [{ threadId: syntheticId(2) }] },
    {
      root: { ...identity(1), sessionId: "private-value-must-not-appear" },
      subagents: [identity(2)],
    },
    { root: identity(1), subagents: [{ ...identity(2), threadId: 123 }] },
  ];
  for (const value of cases)
    assert.throws(
      () => validateTargetConfig(value),
      hasCode("invalid_targets"),
    );
});

test("主会话与子代理之间不得重复使用 session ID 或 thread ID", () => {
  const cases = [
    { root: identity(1), subagents: [identity(1)] },
    { root: identity(1), subagents: [identity(2), identity(2)] },
    {
      root: identity(1),
      subagents: [{ ...identity(2), sessionId: syntheticId(1) }],
    },
    {
      root: identity(1),
      subagents: [{ ...identity(2), threadId: syntheticId(1) }],
    },
    {
      root: identity(1),
      subagents: [
        identity(2),
        { sessionId: syntheticId(3), threadId: syntheticId(2) },
      ],
    },
    {
      root: identity(1),
      subagents: [
        identity(2),
        { sessionId: syntheticId(2), threadId: syntheticId(3) },
      ],
    },
  ];
  for (const value of cases)
    assert.throws(
      () => validateTargetConfig(value),
      hasCode("duplicate_targets"),
    );
});
