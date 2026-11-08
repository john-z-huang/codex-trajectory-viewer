import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { RolloutReaderStore } from "../../server-dist/rollout-reader.js";
import { subagentActivityFromRollout } from "../../server-dist/subagents.js";
import { createRolloutHome } from "./fixtures/rollout-reader.js";

/**
 * 有界代理活动摘要兼容跨行路径和状态回退。
 */
test("有界代理活动摘要兼容跨行路径和状态回退", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "parent.jsonl");
  const contents =
    [
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "sub_agent_activity",
          agent_thread_id: "child-1",
          agent_path: ["workers", "first"],
          kind: "started",
        },
      }),
      JSON.stringify({
        type: "event_msg",
        payload: { type: "sub_agent_activity", agent_thread_id: "child-1" },
      }),
    ].join("\n") + "\n";
  await writeFile(file, contents);

  const reader = new RolloutReaderStore(home);
  const bounded = await reader.readWindow(file, 1);
  assert.deepEqual(bounded.activities, subagentActivityFromRollout(contents));
  assert.deepEqual(bounded.activities, [
    { threadId: "child-1", agentPath: "workers/first", status: "started" },
  ]);
});

/**
 * 物理窗口保留 CRLF、空行、坏行、null 与未换行尾行。
 */
test("物理窗口保留 CRLF、空行、坏行、null 与未换行尾行", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "physical-lines.jsonl");
  const rows = ['{"n":1}\r', "", "null", "{bad", "tail-without-lf"];
  const contents = rows.join("\n");
  await writeFile(file, contents);

  const reader = new RolloutReaderStore(home);
  const window = await reader.readWindow(file, 3);
  assert.equal(window.rollout.totalLines, rows.length);
  assert.equal(window.rollout.totalBytes, Buffer.byteLength(contents));
  assert.deepEqual(
    window.lines.map((line) => line.raw),
    rows,
  );
  assert.deepEqual(
    window.lines.map((line) => line.byteLength),
    rows.map((row) => Buffer.byteLength(row)),
  );
  assert.equal(
    window.lines.some((line) => line.oversized),
    false,
  );
});

/**
 * 行页限制原始文本预算且约束最坏 JSON 转义占用。
 */
test("行页限制原始文本预算且约束最坏 JSON 转义占用", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "escaped-page.jsonl");
  const contents = Array.from({ length: 32 }, () =>
    "\0".repeat(64 * 1024),
  ).join("\n");
  await writeFile(file, contents);
  const reader = new RolloutReaderStore(home);
  const first = await reader.readWindow(file, 1);
  const page = await reader.readPage(file, first.rollout.revision, 1);
  const rawBytes = page.lines.reduce(
    (total, line) => total + Buffer.byteLength(line.raw ?? ""),
    0,
  );
  const serializedBytes = Buffer.byteLength(JSON.stringify(page));

  assert.equal(rawBytes, 2 * 1024 * 1024);
  assert.ok(serializedBytes > rawBytes);
  assert.ok(serializedBytes <= rawBytes * 6 + 4 * 1024);
});

/**
 * 超长 UTF-8 原文经分块和流下载后可完整重构。
 */
test("超长 UTF-8 原文经分块和流下载后可完整重构", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const reader = new RolloutReaderStore(home);

  for (const size of [1024 * 1024, 10 * 1024 * 1024]) {
    const file = path.join(directory, `large-${size}.jsonl`);
    const prefix = Buffer.alloc(16_383, 0x61);
    const multibyte = Buffer.from("🌈", "utf8");
    const suffix = Buffer.alloc(size - prefix.length - multibyte.length, 0x62);
    const expected = Buffer.concat([prefix, multibyte, suffix]);
    await writeFile(file, expected);

    const window = await reader.readWindow(file, 1);
    assert.equal(window.rollout.totalLines, 1);
    assert.equal(window.lines[0].byteLength, size);
    assert.equal(window.lines[0].oversized, true);
    assert.equal(Object.hasOwn(window.lines[0], "raw"), false);
    await assert.rejects(
      reader.readRawChunk(file, window.rollout.revision, 1, 16_384),
      (error) =>
        error.status === 416 && error.code === "offset_not_utf8_boundary",
    );

    const pieces = [];
    let offset = 0;
    let calls = 0;
    while (true) {
      const chunk = await reader.readRawChunk(
        file,
        window.rollout.revision,
        1,
        offset,
      );
      assert.ok(Buffer.byteLength(chunk.raw) <= 16 * 1024);
      pieces.push(Buffer.from(chunk.raw, "utf8"));
      calls += 1;
      assert.ok(calls < 1_000);
      if (chunk.done) break;
      assert.ok(chunk.nextOffset > offset);
      offset = chunk.nextOffset;
    }
    assert.deepEqual(Buffer.concat(pieces), expected);

    const streamed = [];
    for await (const bytes of reader.streamLine(
      file,
      window.rollout.revision,
      1,
    ))
      streamed.push(bytes);
    assert.deepEqual(Buffer.concat(streamed), expected);
  }
});

/**
 * 字面搜索可跨读取块但不能跨物理行。
 */
test("字面搜索可跨读取块但不能跨物理行", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = path.join(directory, "search.jsonl");
  const query = Buffer.from("needle-cross-boundary");
  const prefix = Buffer.alloc(64 * 1024 - 5, 0x61);
  const suffix = Buffer.alloc(64 * 1024, 0x62);
  const contents = Buffer.concat([
    prefix,
    query,
    suffix,
    Buffer.from("\n"),
    Buffer.from("needle"),
    Buffer.from("\n"),
  ]);
  await writeFile(file, contents);

  const reader = new RolloutReaderStore(home);
  const window = await reader.readWindow(file, 1);
  assert.deepEqual(
    await reader.search(file, window.rollout.revision, query.toString(), 0),
    {
      revision: window.rollout.revision,
      lineNumber: 1,
    },
  );
  assert.equal(
    (
      await reader.search(
        file,
        window.rollout.revision,
        "cross-boundaryneedle",
        0,
      )
    ).lineNumber,
    null,
  );
  assert.equal(
    (await reader.search(file, window.rollout.revision, "needle", 1))
      .lineNumber,
    2,
  );
});
