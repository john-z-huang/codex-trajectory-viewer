import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { RolloutReaderStore } from "../../server-dist/rollout-reader.js";
import { createRolloutHome } from "./fixtures/rollout-reader.js";

test("刷新跨块校验旧前缀，补写尾行时重读，改写或替换文件时拒绝接续", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "refresh.jsonl");
  const original = "old\n".repeat(16400) + "partial";
  await writeFile(file, original);
  const reader = new RolloutReaderStore(home);
  const { revision } = (await reader.readWindow(file)).rollout;
  await appendFile(file, "-completed\nnext\n");
  const refresh = () => reader.readWindow(file, 1, undefined, revision);
  const next = await refresh();
  assert.deepEqual(next.rollout.continuation, {
    revision,
    recheckLastLine: true,
  });
  // 另一标签先建立新索引时也验证本次请求的版本，不污染无前缀请求。
  assert.deepEqual(
    (await refresh()).rollout.continuation,
    next.rollout.continuation,
  );
  assert.equal((await reader.readWindow(file)).rollout.continuation, undefined);
  const page = await reader.readPage(
    file,
    next.rollout.revision,
    16401,
    undefined,
    true,
  );
  assert.deepEqual(
    page.lines.map((line) => line.raw),
    ["partial-completed", "next"],
  );

  await writeFile(file, original.replace("old", "new") + "-completed\nmore\n");
  assert.equal((await refresh()).rollout.continuation, undefined);
  const replacement = path.join(directory, "replacement.jsonl");
  await writeFile(replacement, original + "\nmore\n");
  await rename(replacement, file);
  assert.equal((await refresh()).rollout.continuation, undefined);
  await writeFile(file, "short\n");
  assert.equal((await refresh()).rollout.continuation, undefined);
});

/**
 * 追加保持旧窗口可读，刷新包含新增且改写仍失效。
 */
test("追加保持旧窗口可读，刷新包含新增且改写仍失效", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "mutable.jsonl");
  await writeFile(file, "one\ntwo\nthree\n");
  const reader = new RolloutReaderStore(home);
  const first = await reader.readWindow(file, 2);
  await appendFile(file, "four\n");
  const oldPage = await reader.readPage(file, first.rollout.revision, 2);
  assert.equal(oldPage.rollout.totalLines, 3);
  assert.deepEqual(
    oldPage.lines.map((line) => line.raw),
    ["one", "two", "three"],
  );
  const afterAppend = await reader.readWindow(file, 999);
  assert.equal(afterAppend.rollout.totalLines, 4);
  assert.equal(afterAppend.rollout.startLine, 1);
  assert.equal(afterAppend.lines.at(-1).raw, "four");

  const stableRevision = afterAppend.rollout.revision;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await writeFile(file, "four\nthree\ntwo\none\n");
  await assert.rejects(
    reader.readPage(file, stableRevision, 1),
    (error) => error.status === 409,
  );

  const replacementRevision = (await reader.readWindow(file, 1)).rollout
    .revision;
  const replacement = path.join(directory, "replacement.jsonl");
  await writeFile(replacement, "four\nthree\ntwo\none\n");
  await rename(replacement, file);
  await assert.rejects(
    reader.readPage(file, replacementRevision, 1),
    (error) => error.status === 409,
  );

  const beforeTruncate = (await reader.readWindow(file, 1)).rollout.revision;
  await writeFile(file, "one\n");
  await assert.rejects(
    reader.readPage(file, beforeTruncate, 1),
    (error) => error.status === 409,
  );
});

/**
 * 流式原文输出后历史改写导致后续块失败。
 */
test("流式原文输出后历史改写导致后续块失败", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "stream-mutation.jsonl");
  await writeFile(file, "x".repeat(512 * 1024));
  const reader = new RolloutReaderStore(home);
  const window = await reader.readWindow(file, 1);
  const stream = reader.streamLine(file, window.rollout.revision, 1);
  const iterator = stream[Symbol.asyncIterator]();
  const first = await iterator.next();
  assert.equal(first.done, false);
  assert.equal(first.value.length, 64 * 1024);
  await writeFile(file, "y".repeat(512 * 1024));
  await assert.rejects(
    async () => {
      while (!(await iterator.next()).done) {
        /* Consume until revision validation fails. */
      }
    },
    (error) => error.status === 409,
  );
});

/**
 * 索引逐出后追加安全版本仍约束所有读取入口。
 */
test("索引逐出后追加安全版本仍约束所有读取入口", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "append-safe.jsonl");
  const tail = "尾".repeat(30_000);
  const original =
    Array.from({ length: 70 }, (_, i) => `old-${i + 1}`).join("\n") +
    "\n" +
    tail;
  await writeFile(file, original);
  const reader = new RolloutReaderStore(home);
  const initial = await reader.readWindow(file, 1);
  const revision = initial.rollout.revision;
  await appendFile(file, "tail-completed\nnew-only\n");
  const before = await readFile(file);
  // Reconstruct an evicted index from the self-contained version, with the
  // unterminated last line still ending at its original byte boundary.
  const freshReader = new RolloutReaderStore(home);
  const page = await freshReader.readPage(file, revision, 65);
  assert.equal(page.rollout.totalLines, 71);
  assert.equal(page.lines.at(-1).byteLength, Buffer.byteLength(tail));
  assert.equal(
    (await freshReader.search(file, revision, "old-65", 0)).lineNumber,
    65,
  );
  assert.equal(
    (await freshReader.search(file, revision, "new-only", 0)).lineNumber,
    null,
  );
  let raw = "";
  let offset = 0;
  while (true) {
    const chunk = await freshReader.readRawChunk(file, revision, 71, offset);
    raw += chunk.raw;
    if (chunk.done) break;
    offset = chunk.nextOffset;
  }
  assert.equal(raw, tail);
  assert.deepEqual(
    await readFile(file),
    before,
    "page, search and raw reads leave the synthetic rollout unchanged",
  );
  const streamed = [];
  for await (const chunk of freshReader.streamLine(file, revision, 71)) {
    streamed.push(chunk);
    await appendFile(file, "more-appended\n");
  }
  assert.equal(Buffer.concat(streamed).toString(), tail);
  assert.equal(
    (await freshReader.readWindow(file, 999)).lines.at(-1).raw,
    "more-appended",
  );
  assert.equal(
    (await freshReader.readPage(file, revision, 33)).lines[0].raw,
    "old-33",
  );
  assert.ok((await readFile(file)).subarray(0, before.length).equals(before));
  await writeFile(
    file,
    original.replace("old-1", "OLD-1") + "appended-again\n",
  );
  await assert.rejects(
    freshReader.readPage(file, revision, 33),
    (error) => error.status === 409,
  );
});
