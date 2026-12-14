import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createAppServer } from "../../server-dist/index.js";
import { createRolloutHome } from "./fixtures/rollout-reader.js";

/**
 * 在回环地址监听随机测试端口。
 */
async function listen(app) {
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${app.address().port}`;
}

/**
 * 创建本用例的隔离 SQLite fixture。
 */
function createDatabase(file, sql) {
  const database = new DatabaseSync(file);
  try {
    database.exec(sql);
  } finally {
    database.close();
  }
}

/**
 * 各会话窗口及原文视图保持有界且只接受已发现 ID。
 */
test("各会话窗口及原文视图保持有界且只接受已发现 ID", async (t) => {
  const { home, directory } = await createRolloutHome(
    t,
    "codex-viewer-reader-api-",
  );
  const sessionId = "reader-api-session";
  const sessionPath = path.join(directory, "parent.jsonl");
  const meta = {
    timestamp: "2026-10-29T00:00:00Z",
    type: "session_meta",
    payload: { id: sessionId, cwd: "/synthetic/reader" },
  };
  const lines = [JSON.stringify(meta)];
  lines.push(
    JSON.stringify({
      type: "event_msg",
      payload: {
        type: "sub_agent_activity",
        agent_thread_id: "child-api",
        agent_path: ["workers", "api"],
        kind: "started",
      },
    }),
  );
  lines.push(
    JSON.stringify({
      type: "event_msg",
      payload: { type: "sub_agent_activity", agent_thread_id: "child-api" },
    }),
  );
  for (let index = 0; index < 39; index += 1)
    lines.push(
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "input_text", text: `row-${index}` }],
        },
      }),
    );
  lines.push(
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "input_text", text: "literal needle marker" }],
      },
    }),
  );
  const contents = lines.join("\n") + "\n";
  await writeFile(sessionPath, contents);
  const statePath = path.join(home, "state_5.sqlite");
  const historyPath = path.join(home, "thread_history_1.sqlite");
  createDatabase(
    statePath,
    `CREATE TABLE threads(id TEXT, title TEXT, cwd TEXT, model TEXT, tokens_used INTEGER, source TEXT, archived INTEGER, updated_at_ms INTEGER); INSERT INTO threads VALUES ('${sessionId}', 'Synthetic window title', '/synthetic/reader', 'reader-test', 1, 'test', 0, 1793232000000);`,
  );
  createDatabase(
    historyPath,
    `CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER); CREATE TABLE thread_items(thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER); INSERT INTO thread_turns VALUES ('${sessionId}', 'turn-1', 0); INSERT INTO thread_items VALUES ('${sessionId}', 'turn-1', 0);`,
  );
  const filesBefore = new Map(
    await Promise.all(
      [sessionPath, statePath, historyPath].map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
      ]),
    ),
  );

  const app = createAppServer({ home });
  const base = await listen(app);
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const sessions = await (await fetch(`${base}/api/sessions`)).json();
  const session = sessions.find((item) => item.sessionId === sessionId);
  assert.ok(session);

  const windowResponse = await fetch(
    `${base}/api/sessions/${session.id}?view=window&line=42`,
  );
  assert.equal(windowResponse.status, 200);
  const window = await windowResponse.json();
  assert.equal(Object.hasOwn(window, "contents"), false);
  assert.equal(window.title, "Synthetic window title");
  assert.equal(Array.isArray(window.supplement), true);
  assert.equal(window.rollout.totalLines, lines.length);
  assert.equal(window.rollout.startLine, 33);
  assert.equal(window.rollout.endLine, lines.length);
  assert.equal(Object.hasOwn(window.rollout, "warnings"), true);
  const activity = window.subagents.find(
    (item) => item.threadId === "child-api",
  );
  assert.equal(activity.agent.agentPath, "workers/api");
  assert.equal(activity.activityStatus, "started");

  const pageResponse = await fetch(
    `${base}/api/sessions/${session.id}?view=page&revision=${encodeURIComponent(window.rollout.revision)}&line=42`,
  );
  assert.equal(pageResponse.status, 200);
  const page = await pageResponse.json();
  assert.deepEqual(Object.keys(page).sort(), ["lines", "rollout"]);
  assert.equal(page.rollout.startLine, 33);

  const lastLine = lines.length;
  const rawResponse = await fetch(
    `${base}/api/sessions/${session.id}?view=raw&revision=${encodeURIComponent(window.rollout.revision)}&line=${lastLine}&offset=0`,
  );
  assert.equal(rawResponse.status, 200);
  const raw = await rawResponse.json();
  assert.equal(raw.raw, lines.at(-1));
  assert.equal(raw.done, true);

  const searchResponse = await fetch(
    `${base}/api/sessions/${session.id}?view=search&revision=${encodeURIComponent(window.rollout.revision)}&q=needle&afterLine=40`,
  );
  assert.equal(searchResponse.status, 200);
  assert.equal((await searchResponse.json()).lineNumber, lastLine);

  const downloadResponse = await fetch(
    `${base}/api/sessions/${session.id}?view=download&revision=${encodeURIComponent(window.rollout.revision)}&line=${lastLine}`,
  );
  assert.equal(downloadResponse.status, 200);
  assert.match(
    downloadResponse.headers.get("content-type"),
    /^text\/plain; charset=utf-8$/,
  );
  assert.match(
    downloadResponse.headers.get("content-disposition"),
    /^attachment; filename="rollout-line-\d+\.txt"$/,
  );
  assert.equal(
    downloadResponse.headers.get("x-content-type-options"),
    "nosniff",
  );
  assert.deepEqual(
    Buffer.from(await downloadResponse.arrayBuffer()),
    Buffer.from(lines.at(-1)),
  );

  const denied = await fetch(
    `${base}/api/sessions/${Buffer.from("../../outside.jsonl").toString("base64url")}?view=window`,
  );
  assert.equal(denied.status, 404);
  const ignoredPath = await fetch(
    `${base}/api/sessions/${session.id}?view=window&line=1&path=%2Fetc%2Fpasswd`,
  );
  assert.equal(ignoredPath.status, 200);
  assert.equal(Object.hasOwn(await ignoredPath.json(), "contents"), false);
  for (const [file, hash] of filesBefore)
    assert.equal(
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
      hash,
    );

  const invalidLine = await fetch(
    `${base}/api/sessions/${session.id}?view=page&revision=${encodeURIComponent(window.rollout.revision)}&line=0`,
  );
  assert.equal(invalidLine.status, 400);
  await appendFile(sessionPath, "synthetic appended row\n");
  const oldPage = await fetch(
    `${base}/api/sessions/${session.id}?view=page&revision=${encodeURIComponent(window.rollout.revision)}&line=1`,
  );
  assert.equal(oldPage.status, 200);
  assert.equal((await oldPage.json()).rollout.totalLines, lines.length);
  const oldSearch = await fetch(
    `${base}/api/sessions/${session.id}?view=search&revision=${encodeURIComponent(window.rollout.revision)}&q=appended&afterLine=0`,
  );
  assert.equal((await oldSearch.json()).lineNumber, null);
  const oldRaw = await fetch(
    `${base}/api/sessions/${session.id}?view=raw&revision=${encodeURIComponent(window.rollout.revision)}&line=${lastLine}`,
  );
  assert.equal((await oldRaw.json()).raw, lines.at(-1));
  const oldDownload = await fetch(
    `${base}/api/sessions/${session.id}?view=download&revision=${encodeURIComponent(window.rollout.revision)}&line=${lastLine}`,
  );
  assert.equal(await oldDownload.text(), lines.at(-1));
  const refreshed = await fetch(
    `${base}/api/sessions/${session.id}?view=window&line=999&previousRevision=${window.rollout.revision}`,
  );
  const refreshedWindow = await refreshed.json();
  assert.equal(refreshedWindow.rollout.totalLines, lines.length + 1);
  assert.equal(refreshedWindow.lines.at(-1).raw, "synthetic appended row");
  assert.deepEqual(refreshedWindow.rollout.continuation, {
    revision: window.rollout.revision,
    recheckLastLine: false,
  });
  const delta = await fetch(
    `${base}/api/sessions/${session.id}?view=page&revision=${refreshedWindow.rollout.revision}&line=${lines.length + 1}&exact=1`,
  );
  const next = await delta.json();
  assert.equal(next.rollout.startLine, lines.length + 1);
  assert.deepEqual(
    next.lines.map((line) => line.raw),
    ["synthetic appended row"],
  );
  assert.equal(next.rollout.continuation, undefined);
});

/**
 * API 搜索跨读取块边界且完整下载超长原行。
 */
test("API 搜索跨读取块边界且完整下载超长原行", async (t) => {
  const { home, directory } = await createRolloutHome(
    t,
    "codex-viewer-reader-large-api-",
  );
  const query = Buffer.from("needle-cross-block");
  const fixtures = [];
  for (const [index, size] of [1024 * 1024, 10 * 1024 * 1024].entries()) {
    const sessionId = `large-reader-api-${index}`;
    const sessionPath = path.join(directory, `large-${index}.jsonl`);
    const metaLine = Buffer.from(
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-10-29T00:00:00Z",
        payload: { id: sessionId },
      }),
    );
    const row = Buffer.alloc(size, 0x61);
    if (index === 0) {
      const insertionOffset = 64 * 1024 - metaLine.length - 1 - 4;
      query.copy(row, insertionOffset);
    }
    const contents = Buffer.concat([metaLine, Buffer.from("\n"), row]);
    await writeFile(sessionPath, contents);
    fixtures.push({
      sessionId,
      sessionPath,
      row,
      hash: createHash("sha256").update(contents).digest("hex"),
    });
  }

  const app = createAppServer({ home });
  const base = await listen(app);
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const sessions = await (await fetch(`${base}/api/sessions`)).json();
  for (const fixture of fixtures) {
    const session = sessions.find(
      (item) => item.sessionId === fixture.sessionId,
    );
    assert.ok(session);
    const window = await (
      await fetch(`${base}/api/sessions/${session.id}?view=window&line=2`)
    ).json();
    assert.equal(window.lines.length, 2);
    assert.equal(window.lines[1].byteLength, fixture.row.length);
    assert.equal(window.lines[1].oversized, true);
    assert.equal(Object.hasOwn(window.lines[1], "raw"), false);

    if (fixture.sessionId.endsWith("-0")) {
      const search = await fetch(
        `${base}/api/sessions/${session.id}?view=search&revision=${encodeURIComponent(window.rollout.revision)}&q=${encodeURIComponent(query.toString())}&afterLine=0`,
      );
      assert.equal(search.status, 200);
      assert.equal((await search.json()).lineNumber, 2);
    }

    const download = await fetch(
      `${base}/api/sessions/${session.id}?view=download&revision=${encodeURIComponent(window.rollout.revision)}&line=2`,
    );
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), fixture.row);
    assert.equal(
      createHash("sha256")
        .update(await readFile(fixture.sessionPath))
        .digest("hex"),
      fixture.hash,
    );
  }
});
