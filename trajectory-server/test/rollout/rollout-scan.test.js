/**
 * 使用隔离合成数据验证扫描访问者进度、窗口上限及搜索边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RolloutReaderStore } from "../../server-dist/rollout-reader.js";

/**
 * 准备隔离 rollout、只读读取器及临时目录清理。
 */
async function fixture(t, lines = ["one", "two", "three", "four"]) {
  const home = await mkdtemp(path.join(os.tmpdir(), "ctv-rollout-scan-"));
  const directory = path.join(home, "sessions");
  await mkdir(directory);
  const filePath = path.join(directory, "synthetic.jsonl");
  await writeFile(filePath, lines.join("\n") + "\n");
  t.after(() => rm(home, { recursive: true, force: true }));
  const reader = new RolloutReaderStore(home);
  const { rollout } = await reader.readOverview(filePath);
  return { reader, filePath, rollout };
}

/**
 * 验证首行 defer 保持原始继续位置且不计入扫描数。
 */
test("首行 defer 保持原始继续位置且不计入扫描数", async (t) => {
  const { reader, filePath, rollout } = await fixture(t);
  const visits = [];

  const result = await reader.scanWindow(
    {
      filePath,
      revision: rollout.revision,
      window: { firstLine: 2, limit: 2 },
    },
    (state) => {
      visits.push(state);
      return "defer";
    },
  );

  assert.equal(result.scanned, 0);
  assert.equal(result.nextLine, 2);
  assert.equal(result.scanLimited, false);
  assert.deepEqual(result.rollout, rollout);
  assert.equal(visits.length, 1);
  assert.equal(visits[0].line.lineNumber, 2);
  assert.equal(visits[0].scanned, 1);
  assert.equal(visits[0].matches, true);
  assert.deepEqual(visits[0].metadata, rollout);
});

/**
 * 验证已扫描行后的 defer 只提交此前行的扫描进度。
 */
test("已扫描行后的 defer 只提交此前行的扫描进度", async (t) => {
  const { reader, filePath, rollout } = await fixture(t);
  const visited = [];

  const result = await reader.scanWindow(
    {
      filePath,
      revision: rollout.revision,
      window: { firstLine: 1, limit: 4 },
    },
    ({ line, scanned }) => {
      visited.push([line.lineNumber, scanned]);
      return line.lineNumber === 2 ? "defer" : "continue";
    },
  );

  assert.deepEqual(visited, [
    [1, 1],
    [2, 2],
  ]);
  assert.equal(result.scanned, 1);
  assert.equal(result.nextLine, 2);
  assert.equal(result.scanLimited, false);
});

/**
 * 验证stop 提交当前已访问行并定位其后一物理行。
 */
test("stop 提交当前已访问行并定位其后一物理行", async (t) => {
  const { reader, filePath, rollout } = await fixture(t);
  const visited = [];

  const result = await reader.scanWindow(
    {
      filePath,
      revision: rollout.revision,
      window: { firstLine: 1, limit: 4 },
    },
    ({ line }) => {
      visited.push(line.lineNumber);
      return line.lineNumber === 2 ? "stop" : "continue";
    },
  );

  assert.deepEqual(visited, [1, 2]);
  assert.equal(result.scanned, 2);
  assert.equal(result.nextLine, 3);
  assert.equal(result.scanLimited, false);
});

/**
 * 验证扫描窗口耗尽且仍有物理行时明确 scanLimited。
 */
test("扫描窗口耗尽且仍有物理行时明确 scanLimited", async (t) => {
  const { reader, filePath, rollout } = await fixture(t);

  const result = await reader.scanWindow(
    {
      filePath,
      revision: rollout.revision,
      window: { firstLine: 1, limit: 2 },
    },
    () => "continue",
  );

  assert.equal(result.scanned, 2);
  assert.equal(result.nextLine, 3);
  assert.equal(result.scanLimited, true);
  assert.deepEqual(result.rollout, rollout);
});

/**
 * 验证窗口到达文件末尾时不会误报扫描受限。
 */
test("窗口到达文件末尾时不会误报扫描受限", async (t) => {
  const { reader, filePath, rollout } = await fixture(t);

  const result = await reader.scanWindow(
    {
      filePath,
      revision: rollout.revision,
      window: { firstLine: 3, limit: 2 },
    },
    () => "continue",
  );

  assert.equal(result.scanned, 2);
  assert.equal(result.nextLine, null);
  assert.equal(result.scanLimited, false);
});

/**
 * 验证超大行字面搜索不能把后一物理行命中算入当前行。
 */
test("超大行字面搜索不能把后一物理行命中算入当前行", async (t) => {
  const { reader, filePath, rollout } = await fixture(t, [
    "x".repeat(128 * 1024),
    "needle",
    "tail",
  ]);
  const visited = [];

  const result = await reader.scanWindow(
    {
      filePath,
      revision: rollout.revision,
      window: { firstLine: 1, limit: 3 },
      query: "needle",
    },
    ({ line, matches }) => {
      visited.push([line.lineNumber, matches, line.oversized]);
      return matches ? "stop" : "continue";
    },
  );

  assert.deepEqual(visited, [
    [1, false, true],
    [2, true, false],
  ]);
  assert.equal(result.scanned, 2);
  assert.equal(result.nextLine, 3);
});

/**
 * 验证超大行跨读取块的字面命中仍返回本行。
 */
test("超大行跨读取块的字面命中仍返回本行", async (t) => {
  const { reader, filePath, rollout } = await fixture(t, [
    "x".repeat(64 * 1024 - 2) + "needle" + "x".repeat(64 * 1024),
    "tail",
  ]);
  let matchedLine;

  const result = await reader.scanWindow(
    {
      filePath,
      revision: rollout.revision,
      window: { firstLine: 1, limit: 2 },
      query: "needle",
    },
    ({ line, matches }) => {
      assert.equal(matches, true);
      matchedLine = line;
      return "stop";
    },
  );

  assert.equal(matchedLine.lineNumber, 1);
  assert.equal(matchedLine.raw, undefined);
  assert.equal(matchedLine.oversized, true);
  assert.equal(result.scanned, 1);
  assert.equal(result.nextLine, 2);
});

/**
 * 验证已取消的扫描不会调用访问者。
 */
test("已取消的扫描不会调用访问者", async (t) => {
  const { reader, filePath, rollout } = await fixture(t);
  const controller = new AbortController();
  controller.abort();
  let visits = 0;

  await assert.rejects(
    reader.scanWindow(
      {
        filePath,
        revision: rollout.revision,
        window: { firstLine: 1, limit: 2 },
        signal: controller.signal,
      },
      () => {
        visits += 1;
        return "continue";
      },
    ),
    { name: "AbortError" },
  );

  assert.equal(visits, 0);
});
