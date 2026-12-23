import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  readFile,
  appendFile,
  symlink,
  rename,
} from "node:fs/promises";
import { zstdCompressSync } from "node:zlib";
import { decodeHistory } from "../../server-dist/codex-app-server-history-compat/compression.js";
import { open, link, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HistoryCompat } from "../../server-dist/codex-app-server-history-compat/index.js";
import { CodexAppServerProtocolImplWarp } from "../../server-dist/codex-app-server-protocol-impl-warp/index.js";
import { history, thread } from "../support/history.js";

const row = (type, payload) =>
  JSON.stringify({ type, payload, timestamp: "2026-01-01T00:00:00Z" }) + "\n";
const meta = row("session_meta", {
  id: "parent",
  base_instructions: { text: "initial" },
});
const start = (turn_id) => row("event_msg", { type: "task_started", turn_id });
const response = (type, extra) => row("response_item", { type, ...extra });
const message = (role, text) =>
  response("message", { role, content: [{ type: "input_text", text }] });
async function setup(t, body, options = {}) {
  const home = await mkdtemp(join(tmpdir(), "history-compat-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(join(home, "sessions"));
  const file = join(home, "sessions", "rollout-test.jsonl");
  await writeFile(file, body);
  const mock = history([
    thread("parent", { path: options.index ? null : file }),
  ]);
  const compat = new HistoryCompat({ home, sqliteHome: home });
  const api = new CodexAppServerProtocolImplWarp(
    mock,
    options.off ? undefined : compat,
  );
  const [session] = await api.list();
  const read = (cursor = "", signal = new AbortController().signal) =>
    api.detail(session.id, new URL("http://localhost/" + cursor), signal);
  return { home, file, read, mock };
}
test("按轮次合并，保留同文重复、原始调用、前置和无法归属的记录", async (t) => {
  const source =
    meta +
    message("developer", "before") +
    start("unmatched") +
    row("future", { value: false }) +
    start("earlier") +
    row("turn_context", { turn_id: "earlier", cwd: "/old" }) +
    start("latest") +
    message("user", "**合成问题**") +
    message("user", "**合成问题**") +
    response("function_call", {
      call_id: "cmd",
      name: "exec_command",
      arguments: "args",
    }) +
    row("event_msg", { type: "exec_command_end", call_id: "cmd" }) +
    response("function_call_output", { call_id: "cmd", output: "result" }) +
    message("assistant", "合成回复");
  const { read, file, mock } = await setup(t, source);
  const stale = await read("?cursor=older");
  assert.match(stale.localHistory.reason, /前页/);
  assert.equal(stale.turns[0].id, "earlier");
  const first = await read();
  assert.equal(first.localHistory.status, "complete");
  assert.deepEqual(
    first.localHistory.records.map((r) => r.event),
    ["session_meta", "message"],
  );
  const turn = first.turns[0];
  assert.deepEqual(
    turn.items.filter((i) => i.type !== "localHistory"),
    mock.items,
  );
  assert.deepEqual(
    turn.items.filter((i) => i.type === "localHistory").map((i) => i.event),
    ["task_started", "message", "function_call", "function_call_output"],
  );
  assert.equal(turn.matchedRecords.cmd[0].event, "exec_command_end");
  assert.ok(
    turn.items.findIndex((i) => i.event === "function_call") <
      turn.items.findIndex((i) => i.id === "cmd"),
  );
  const next = await read("?cursor=older");
  assert.equal(next.localHistory.revision, first.localHistory.revision);
  assert.deepEqual(
    next.localHistory.records.map((r) => r.event),
    ["task_started", "future"],
  );
  assert.equal(next.turns[0].items[1].event, "turn_context");
  assert.equal(await readFile(file, "utf8"), source);
  const off = await setup(t, source, { off: true });
  assert.equal((await off.read()).localHistory, undefined);
});
test("不完整行、追加、替换、截断与取消", async (t) => {
  const { file, read } = await setup(t, meta + start("latest") + '{"type":');
  const first = await read();
  assert.equal(first.localHistory.status, "partial");
  await appendFile(file, '"future","payload":{}}\n');
  assert.match((await read("?cursor=older")).localHistory.reason, /变化/);
  const refreshed = await read();
  assert.equal(refreshed.localHistory.status, "complete");
  assert.equal(refreshed.turns[0].items.at(-1).event, "future");
  await rename(file, file + ".old");
  await writeFile(file, meta);
  assert.notEqual(
    (await read()).localHistory.revision,
    refreshed.localHistory.revision,
  );
  await writeFile(file, "");
  assert.equal((await read()).localHistory.status, "unavailable");
  await assert.rejects(read("", AbortSignal.abort()), { name: "AbortError" });
});
test("拒绝其他线程、越界链接与缺失文件，官方数据仍可用", async (t) => {
  const { home, read, file, mock } = await setup(
    t,
    meta + row("event_msg", { thread_id: "other" }),
  );
  assert.match((await read()).localHistory.reason, /其他线程/);
  await writeFile(file, row("session_meta", { id: "wrong" }));
  assert.match((await read()).localHistory.reason, /不匹配/);
  await rm(file);
  const failed = (await read()).localHistory;
  assert.equal(failed.status, "unavailable");
  assert.equal(failed.reason, "找不到本地历史文件或所在目录");
  const outside = join(home, "outside.jsonl");
  await writeFile(outside, meta);
  await symlink(outside, file);
  const result = await read();
  assert.equal(result.localHistory.status, "unavailable");
  assert.deepEqual(result.turns[0].items, mock.items);
});
test("仅缺少路径时使用只读索引，拒绝活动 WAL 与损坏索引", async (t) => {
  const { file, home, read } = await setup(t, meta, { index: true });
  const dbPath = join(home, "state_5.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY, rollout_path TEXT)");
  db.prepare("INSERT INTO threads VALUES (?,?)").run("parent", file);
  db.close();
  const before = await readFile(dbPath);
  assert.equal((await read()).localHistory.status, "complete");
  assert.deepEqual(await readFile(dbPath), before);
  await writeFile(dbPath + "-wal", "synthetic");
  assert.match((await read()).localHistory.reason, /活动日志/);
  await rm(dbPath + "-wal");
  await writeFile(dbPath, "broken");
  const failed = (await read()).localHistory;
  assert.equal(failed.status, "unavailable");
  assert.equal(failed.reason, "无法读取本地线程索引");
});

test("多轮分段读取及缓存重读不会累积监听器，跨块和末行内容保持完整", async (t) => {
  const ids = Array.from({ length: 32 }, (_, i) => "turn-" + i);
  const longText = "跨块中文".repeat(12000);
  const source = (
    meta +
    ids
      .map((id, i) => start(id) + message("developer", i === 1 ? longText : id))
      .join("")
  ).trimEnd();
  const { home, file } = await setup(t, source);
  const compat = new HistoryCompat({ home, sqliteHome: home });
  const signal = new AbortController().signal;
  const warnings = [];
  function capture(warning) {
    if (warning.name === "MaxListenersExceededWarning")
      warnings.push(warning.message);
  }
  process.on("warning", capture);
  t.after(() => process.off("warning", capture));
  for (let pass = 0; pass < 2; pass++) {
    const result = await compat.read({
      id: "parent",
      path: file,
      turnIds: ids,
      first: true,
      last: true,
      signal,
    });
    assert.equal(result.partial, false);
    assert.deepEqual([...result.selected.keys()], [null, ...ids]);
    for (const [i, id] of ids.entries()) {
      const rows = result.selected.get(id);
      assert.deepEqual(
        rows.map((r) => r.sequence),
        [2 * i + 2, 2 * i + 3],
      );
      assert.equal(
        rows[1].raw.payload.content[0].text,
        i === 1 ? longText : id,
      );
    }
  }
  assert.equal(await readFile(file, "utf8"), source);
  assert.deepEqual(warnings, []);
});

const compress = (source) => zstdCompressSync(Buffer.from(source));
test("压缩历史按页与普通历史一致，跨块、末行、关联原文和未归属记录完整", async (t) => {
  const text = "跨块中文".repeat(18000);
  const body = (
    meta +
    message("developer", "before") +
    start("unmatched") +
    row("world_state", { value: 1 }) +
    start("earlier") +
    message("developer", text) +
    start("latest") +
    row("event_msg", { type: "exec_command_end", call_id: "cmd" }) +
    message("assistant", "合成回复")
  ).trimEnd();
  const { read, file, home } = await setup(t, body);
  const plain = await read();
  const older = await read("?cursor=older");
  const data = compress(body);
  await writeFile(file + ".zst", data);
  assert.equal(
    (await read()).localHistory.revision,
    plain.localHistory.revision,
  );
  await rm(file);
  assert.match((await read("?cursor=older")).localHistory.reason, /已变化/);
  const first = await read();
  const next = await read("?cursor=older");
  assert.equal(first.localHistory.status, "complete");
  assert.notEqual(first.localHistory.revision, plain.localHistory.revision);
  assert.equal(first.localHistory.revision, next.localHistory.revision);
  for (const [expected, actual] of [
    [plain, first],
    [older, next],
  ]) {
    assert.deepEqual(actual.turns, expected.turns);
    assert.deepEqual(
      actual.localHistory.records,
      expected.localHistory.records,
    );
  }
  assert.deepEqual(await readFile(file + ".zst"), data);
  assert.deepEqual(await readdir(join(home, "sessions")), [
    "rollout-test.jsonl.zst",
  ]);
});
test("显式压缩路径仍优先普通文件，部分坏行可见，身份不符拒绝整页", async (t) => {
  const { home, file } = await setup(t, meta);
  const compat = new HistoryCompat({ home, sqliteHome: home });
  const path = file + ".zst";
  const read = () =>
    compat.read({
      id: "parent",
      path,
      first: true,
      last: false,
      turnIds: ["latest"],
      signal: new AbortController().signal,
    });
  await writeFile(path, compress(meta + "bad\n" + start("latest")));
  assert.equal((await read()).partial, false);
  await rm(file);
  const page = await read();
  assert.equal(page.partial, true);
  assert.equal(page.selected.get("latest")[0].sequence, 3);
  await writeFile(
    path,
    compress(
      meta + start("other") + row("event_msg", { thread_id: "elsewhere" }),
    ),
  );
  await assert.rejects(read(), /其他线程/);
  await writeFile(path, compress(row("session_meta", { id: "wrong" })));
  await assert.rejects(read(), /不匹配/);
});
test("截断和无效压缩帧不影响官方结果，可重新读取", async (t) => {
  const { file, read, mock } = await setup(t, meta);
  await rm(file);
  const frame = compress(meta + start("latest"));
  for (const data of [
    frame.subarray(0, -1),
    Buffer.from("bad"),
    Buffer.alloc(0),
  ]) {
    await writeFile(file + ".zst", data);
    const page = await read();
    assert.equal(page.localHistory.status, "unavailable");
    assert.match(page.localHistory.reason, /解压失败/);
    assert.deepEqual(page.turns[0].items, mock.items);
  }
  await writeFile(file + ".zst", frame);
  assert.equal((await read()).localHistory.status, "complete");
});
test("拒绝压缩文件链接和普通文件的悬空链接，不以回退绕过校验", async (t) => {
  const { file, home, read } = await setup(t, meta);
  const path = file + ".zst";
  const outside = join(home, "outside.zst");
  await writeFile(outside, compress(meta));
  await rm(file);
  await symlink(outside, path);
  assert.match((await read()).localHistory.reason, /独立文件/);
  await rm(path);
  await link(outside, path);
  assert.match((await read()).localHistory.reason, /独立文件/);
  await rm(path);
  await writeFile(path, compress(meta));
  await symlink("missing", file);
  assert.match((await read()).localHistory.reason, /独立文件/);
});
test("并发读取压缩历史时单独取消不会影响其他请求", async (t) => {
  const { file, home } = await setup(t, meta);
  await rm(file);
  await writeFile(
    file + ".zst",
    compress(
      meta + start("latest") + message("developer", "x".repeat(1024 * 1024)),
    ),
  );
  const compat = new HistoryCompat({ home, sqliteHome: home });
  const read = (signal) =>
    compat.read({
      id: "parent",
      path: file,
      first: true,
      last: true,
      turnIds: ["latest"],
      signal,
    });
  const controller = new AbortController();
  const aborted = assert.rejects(read(controller.signal), {
    name: "AbortError",
  });
  const success = read(new AbortController().signal);
  setImmediate(() => controller.abort());
  await aborted;
  assert.equal((await success).selected.get("latest").length, 2);
});

test("解压首块后取消，管道立即拒绝并释放资源", async (t) => {
  const { file } = await setup(t, meta);
  const compressed = compress(
    meta + message("developer", "x".repeat(1024 * 1024)),
  );
  await writeFile(file + ".zst", compressed);
  const handle = await open(file + ".zst", "r");
  const controller = new AbortController();
  let received = 0;
  try {
    await assert.rejects(
      decodeHistory(handle, controller.signal, async (source) => {
        for await (const chunk of source) {
          received += chunk.length;
          controller.abort();
        }
      }),
      { name: "AbortError" },
    );
    assert.ok(received > 0 && received < 1024 * 1024);
  } finally {
    await handle.close();
  }
  assert.equal(handle.fd, -1);
  assert.deepEqual(await readFile(file + ".zst"), compressed);
});
