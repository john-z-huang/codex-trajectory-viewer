import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import {
  RolloutReaderStore,
  ROLLOUT_MAX_LINE_BYTES,
} from "../../server-dist/rollout-reader.js";
import { createRolloutHome } from "./fixtures/rollout-reader.js";

test("物理行在预览上限内保留完整正文，超出一个字节也不丢后续空行和尾行", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "preview-boundary.jsonl");
  const bounded = "a".repeat(ROLLOUT_MAX_LINE_BYTES);
  const source = [bounded, `${bounded}b`, "", "\r", "尾行"].join("\n");
  await writeFile(file, source);

  const page = await new RolloutReaderStore(home).readWindow(file);

  assert.equal(page.rollout.totalLines, 5);
  assert.deepEqual(page.lines, [
    {
      lineNumber: 1,
      byteLength: ROLLOUT_MAX_LINE_BYTES,
      oversized: false,
      raw: bounded,
    },
    { lineNumber: 2, byteLength: ROLLOUT_MAX_LINE_BYTES + 1, oversized: true },
    { lineNumber: 3, byteLength: 0, oversized: false, raw: "" },
    { lineNumber: 4, byteLength: 1, oversized: false, raw: "\r" },
    { lineNumber: 5, byteLength: 6, oversized: false, raw: "尾行" },
  ]);
  assert.equal(await readFile(file, "utf8"), source);
});

test("大量行之后仍能从稀疏检查点重定位首行，并拒绝 UTF-8 字符中间的偏移", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "span-boundary.jsonl");
  const source = `汉字\r${"\n".repeat(4101)}tail`;
  await writeFile(file, source);
  const reader = new RolloutReaderStore(home);
  const page = await reader.readWindow(file, 4102);

  const raw = await reader.readRawChunk(file, page.rollout.revision, 1, 0);

  assert.equal(raw.raw, "汉字\r");
  assert.equal(raw.byteLength, 7);
  assert.equal(raw.done, true);
  await assert.rejects(reader.readRawChunk(file, page.rollout.revision, 1, 1), {
    status: 416,
    code: "offset_not_utf8_boundary",
  });
  assert.equal(await readFile(file, "utf8"), source);
});
