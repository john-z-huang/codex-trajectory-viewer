import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRolloutText,
  projectRolloutLines,
} from "../../src/lib/rollout.ts";

test("会话元数据展示完整基础指令并保留初始消息，来源信息仅留在原始 JSON", () => {
  const instructions =
    "# 合成基础指令\n\n" + "仅为测试展示的文本。\n".repeat(1000) + "指令末尾";
  const raw = JSON.stringify({
    type: "session_meta",
    payload: {
      initial_user_message: "初始消息",
      base_instructions: {
        text: instructions,
        provenance: { model: "synthetic-provenance" },
      },
    },
  });
  const [entry] = parseRolloutText(raw);
  const expected = `初始消息\n\n基础指令（base_instructions）\n${instructions}`;
  assert.equal(entry.kind, "metadata");
  assert.equal(entry.text, expected);
  assert.notEqual(entry.markdown, true);
  assert.equal(entry.text.includes("synthetic-provenance"), false);
  const [paged] = projectRolloutLines([{ lineNumber: 1, raw }], {
    revision: "synthetic",
  });
  assert.equal(paged.text, expected);
  assert.equal(paged.originalLocator.lineNumber, 1);
});

test("session_meta_entry 兼容基础指令，缺失或损坏指令字段不影响原消息", () => {
  const payloads = [
    { base_instructions: { text: "合成指令" } },
    { initial_user_message: "原消息" },
    { initial_user_message: "原消息", base_instructions: null },
    {
      initial_user_message: "原消息",
      base_instructions: { text: { invalid: true } },
    },
    { initial_user_message: "原消息", base_instructions: { text: "" } },
  ];
  const entries = parseRolloutText(
    payloads
      .map((payload) => JSON.stringify({ type: "session_meta_entry", payload }))
      .join("\n"),
  );
  assert.deepEqual(
    entries.map((entry) => entry.text),
    [
      "基础指令（base_instructions）\n合成指令",
      "原消息",
      "原消息",
      "原消息",
      "原消息",
    ],
  );
});
