import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAppServer } from "../../server-dist/index.js";

const thread = "019a0000-0000-7000-8000-000000000001";
const middle = "019a0000-0000-7000-8000-000000000002";
const last = "019a0000-0000-7000-8000-000000000003";
const filename = (id) =>
  "rollout-2026-08-24T10-00-00-" +
  (id === thread ? thread : thread + "_" + id) +
  ".jsonl";
const meta = (id, offset) =>
  JSON.stringify({
    type: "session_meta",
    payload: {
      id: thread,
      history_base: id && { thread_id: id, end_byte_offset: offset },
    },
  }) + "\r\n";
const prompt = (message) =>
  JSON.stringify({
    type: "event_msg",
    payload: { type: "user_message", message },
  }) + "\r\n";

async function fixture(t, files) {
  const home = await mkdtemp(path.join(os.tmpdir(), "viewer-history-base-"));
  const app = createAppServer({ home, sqliteHome: home });
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await rm(home, { recursive: true, force: true });
  });
  const paths = [];
  for (const [id, contents, dir = "sessions"] of files) {
    await mkdir(path.join(home, dir), { recursive: true });
    const file = path.join(home, dir, filename(id));
    await writeFile(file, contents);
    paths.push(file);
  }
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + app.address().port + "/api/sessions";
  const sessions = await (await fetch(url)).json();
  const current = sessions.find((s) => s.filename === filename(last));
  assert.ok(current);
  assert.equal("_historyBase" in current, false);
  const response = await fetch(url + "/" + current.id + "?view=window");
  assert.equal(response.status, 200);
  const window = await response.json();
  assert.equal(window.id, current.id);
  assert.equal("_historyBase" in window, false);
  for (const [i, file] of paths.entries())
    assert.equal(await readFile(file, "utf8"), files[i][1]);
  return { window, sessions };
}

test("沿物理文件 ID 从归档继承 UTF-8 与 CRLF 行，回退位置保留原文件版本且不携带旧分支预览", async (t) => {
  const first = meta() + prompt("第一轮 🍊");
  const second = meta(thread, Buffer.byteLength(first));
  const { window, sessions } = await fixture(t, [
    [thread, first + prompt("废弃结尾"), "archived_sessions"],
    [middle, second + prompt("废弃预览")],
    [last, meta(middle, Buffer.byteLength(second)) + prompt("现行任务")],
  ]);
  const { prefixes, warning } = window.treeHistory;
  assert.equal(warning, undefined);
  assert.equal(window.preview, "现行任务");
  assert.deepEqual(
    prefixes.map((p) => p.source.id),
    [thread, middle].map(
      (id) => sessions.find((s) => s.filename === filename(id)).id,
    ),
  );
  assert.deepEqual(
    prefixes.map((p) => [
      p.source.archived,
      p.lineLimit,
      p.rollout.totalLines,
      p.endByteOffset,
    ]),
    [
      [true, 2, 3, Buffer.byteLength(first)],
      [false, 1, 2, Buffer.byteLength(second)],
    ],
  );
  assert.ok(
    prefixes.every((p) => p.rollout.revision && p.source.sessionId === thread),
  );
  assert.doesNotMatch(JSON.stringify(window), /废弃|_path|_historyBase/);
});

test("被回退掉的 session_meta 不会继续扩展历史链", async (t) => {
  const retained = "{invalid\r\n" + prompt("保留");
  const { window } = await fixture(t, [
    [middle, retained + meta(last, 1)],
    [last, meta(middle, Buffer.byteLength(retained))],
  ]);
  assert.equal(window.treeHistory.warning, undefined);
  assert.deepEqual(
    window.treeHistory.prefixes.map((p) => p.lineLimit),
    [2],
  );
});

test("循环、缺失、同名基准和行内偏移均明确提示，当前窗口仍可用", async (t) => {
  const contents = meta() + prompt("多字节");
  const prefixSize = Buffer.byteLength(contents);
  for (const [reason, id, offset, files] of [
    [/循环/, last, 2, []],
    [/未发现/, middle, 1, []],
    [
      /不唯一/,
      thread,
      prefixSize,
      [
        [thread, contents],
        [thread, contents, "archived_sessions"],
      ],
    ],
    [/行边界/, thread, prefixSize - 1, [[thread, contents]]],
    [/超过/, thread, 64 * 1024 * 1024 + 1, [[thread, contents]]],
  ]) {
    const { window } = await fixture(t, [
      ...files,
      [last, meta(id, offset) + prompt("仅当前")],
    ]);
    assert.match(window.treeHistory.warning, reason);
    assert.deepEqual(window.treeHistory.prefixes, []);
    assert.equal(window.lines.length, 2);
  }
});
