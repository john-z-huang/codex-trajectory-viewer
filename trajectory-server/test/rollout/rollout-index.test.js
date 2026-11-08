import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  RolloutReaderStore,
  ROLLOUT_INDEX_CACHE_MAX_FILES,
  ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES,
} from "../../server-dist/rollout-reader.js";
import { createRolloutHome } from "./fixtures/rollout-reader.js";

/**
 * 不同规模短行始终使用固定窗口与有界稀疏索引。
 */
test("不同规模短行始终使用固定窗口与有界稀疏索引", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const reader = new RolloutReaderStore(home);

  for (const count of [1_000, 10_000, 50_000]) {
    const file = path.join(directory, `short-${count}.jsonl`);
    const contents =
      Array.from({ length: count }, (_, index) =>
        JSON.stringify({ i: index }),
      ).join("\n") + "\n";
    await writeFile(file, contents);
    const window = await reader.readWindow(file, count);
    assert.equal(window.rollout.totalLines, count);
    assert.equal(window.rollout.totalBytes, Buffer.byteLength(contents));
    assert.equal(
      window.rollout.startLine,
      Math.floor((count - 1) / 32) * 32 + 1,
    );
    assert.ok(window.lines.length <= 32);
    assert.ok(
      window.rollout.indexBytes <= ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES,
    );
    assert.ok(window.rollout.indexStride >= 128);
  }

  const diagnostics = reader.getDiagnostics();
  assert.ok(diagnostics.cachedFiles <= ROLLOUT_INDEX_CACHE_MAX_FILES);
  assert.ok(diagnostics.logicalBytes <= ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES);
});

/**
 * 大量物理行的检查点压缩保持索引和原始定位有界。
 */
test("大量物理行的检查点压缩保持索引和原始定位有界", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "many-empty-lines.jsonl");
  const totalLines = 524_289;
  await writeFile(file, "\n".repeat(totalLines));
  const reader = new RolloutReaderStore(home);
  const window = await reader.readWindow(file, 524_250);

  assert.equal(window.rollout.totalLines, totalLines);
  assert.ok(window.rollout.indexStride > 128);
  assert.ok(window.rollout.indexBytes <= ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES);
  assert.equal(window.rollout.startLine, 524_225);
  assert.equal(window.lines[0].lineNumber, 524_225);
  assert.equal(window.lines.at(-1).lineNumber, 524_256);
  const raw = await reader.readRawChunk(
    file,
    window.rollout.revision,
    524_250,
    0,
  );
  assert.equal(raw.lineNumber, 524_250);
  assert.equal(raw.byteLength, 0);
  assert.equal(raw.done, true);
});

/**
 * 索引 LRU 遵守文件预算且取消会结束活动构建。
 */
test("索引 LRU 遵守文件预算且取消会结束活动构建", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const reader = new RolloutReaderStore(home);
  const files = [];
  for (let index = 0; index < ROLLOUT_INDEX_CACHE_MAX_FILES + 1; index += 1) {
    const file = path.join(directory, `cache-${index}.jsonl`);
    files.push(file);
    await writeFile(file, `row-${index}\n`);
    await reader.readWindow(file, 1);
  }
  const afterEviction = reader.getDiagnostics();
  assert.equal(afterEviction.cachedFiles, ROLLOUT_INDEX_CACHE_MAX_FILES);
  assert.ok(afterEviction.evictions >= 1);
  const buildsBefore = afterEviction.builds;
  await reader.readWindow(files[0], 1);
  assert.equal(reader.getDiagnostics().builds, buildsBefore + 1);

  const large = path.join(directory, "abort.jsonl");
  await writeFile(large, "x".repeat(2 * 1024 * 1024));
  const controller = new AbortController();
  const pending = reader.readWindow(large, 1, controller.signal);
  controller.abort();
  await assert.rejects(pending, (error) => error.name === "AbortError");
});

/**
 * 并发索引构建不超过固定名额。
 */
test("并发索引构建不超过固定名额", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const reader = new RolloutReaderStore(home);
  const contents = "x".repeat(1024 * 1024);
  const files = await Promise.all(
    Array.from({ length: 4 }, async (_, index) => {
      const file = path.join(directory, `parallel-${index}.jsonl`);
      await writeFile(file, contents);
      return file;
    }),
  );
  await Promise.all(files.map((file) => reader.readWindow(file, 1)));
  assert.ok(reader.getDiagnostics().maxConcurrentBuilds <= 2);
});
