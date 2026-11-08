import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readSessionSupplementSnapshot } from "../../server-dist/sqlite-reader.js";

test("轮次消息按 ID 跨分页关联，隔离其他会话及轮次并保留原始行", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "turn-messages-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "thread_history_1.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, first_user_item_id TEXT, final_agent_item_id TEXT, summary TEXT);
    CREATE TABLE thread_items(thread_id TEXT, turn_id TEXT, item_id TEXT, item_json TEXT);
    INSERT INTO thread_turns VALUES ('target', 'turn', 'user', 'final', 'raw summary'),
      ('target', 'missing', 'absent', NULL, ''), ('target', 'duplicate', 'duplicate', NULL, '');
    INSERT INTO thread_items VALUES ('target', 'turn', 'user', '{"type":"userMessage","content":"question"}');
  `);
  const insert = db.prepare("INSERT INTO thread_items VALUES (?, ?, ?, ?)");
  for (let index = 0; index < 55; index++)
    insert.run("target", "turn", `tool-${index}`, "{}");
  insert.run(
    "target",
    "turn",
    "final",
    '{"type":"agentMessage","text":"answer"}',
  );
  insert.run("other", "turn", "user", "foreign thread");
  insert.run("target", "other-turn", "user", "foreign turn");
  insert.run("target", "duplicate", "duplicate", "ambiguous 1");
  insert.run("target", "duplicate", "duplicate", "ambiguous 2");
  db.close();
  const before = await readFile(file);
  const initial = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  const history = initial.supplement[1];
  const turns = history.tables.find((table) => table.table === "thread_turns");
  const items = history.tables.find((table) => table.table === "thread_items");
  assert.equal(
    items.rows.some((row) => row.item_id === "final"),
    false,
  );
  assert.equal(
    turns.turnMessages[0].firstUserItem.item_json,
    '{"type":"userMessage","content":"question"}',
  );
  assert.equal(
    turns.turnMessages[0].finalAgentItem.item_json,
    '{"type":"agentMessage","text":"answer"}',
  );
  assert.deepEqual(turns.turnMessages.slice(1), [
    { firstUserItem: null, finalAgentItem: null },
    { firstUserItem: null, finalAgentItem: null },
  ]);
  assert.equal(turns.rows[0].summary, "raw summary");
  assert.equal(Object.hasOwn(turns.rows[0], "firstUserItem"), false);
  const again = await readSessionSupplementSnapshot(
    home,
    { sessionId: "target" },
    { revision: initial.supplementRevision },
  );
  assert.deepEqual(
    again.supplement.find(
      (source) => source.database === "thread_history_1.sqlite",
    ).tables[0].turnMessages,
    turns.turnMessages,
  );
  assert.deepEqual(await readFile(file), before);
});

test("缺少关联字段的旧 schema 仍可读取轮次原始记录", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "turn-messages-legacy-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(home, "thread_history_1.sqlite"));
  db.exec(
    "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT); INSERT INTO thread_turns VALUES ('target', 'turn');",
  );
  db.close();
  const result = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  assert.deepEqual(result.supplement[1].tables[0].rows, [
    { thread_id: "target", turn_id: "turn" },
  ]);
});

test("消息无 thread_id 时按轮次关联并支持 id 主键", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "turn-messages-parent-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(home, "thread_history_1.sqlite"));
  db.exec(`
    CREATE TABLE thread_turns(thread_id TEXT, id TEXT, first_user_item_id TEXT, final_agent_item_id TEXT);
    CREATE TABLE thread_items(id TEXT, thread_turn_id TEXT, item_json TEXT);
    INSERT INTO thread_turns VALUES ('target', 'turn', 'user', 'final');
    INSERT INTO thread_items VALUES ('user', 'turn', '{"type":"userMessage","content":"question"}'),
      ('final', 'turn', '{"type":"agentMessage","text":"answer"}'),
      ('user', 'foreign-turn', 'foreign');
  `);
  db.close();
  const result = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  const messages = result.supplement[1].tables[0].turnMessages[0];
  assert.equal(messages.firstUserItem.thread_turn_id, "turn");
  assert.equal(messages.finalAgentItem.id, "final");
});
