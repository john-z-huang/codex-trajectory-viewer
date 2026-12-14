import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  readSessionSupplement,
  readSessionSupplementSnapshot,
  SupplementRevisionError,
} from "../../server-dist/sqlite-reader.js";

/**
 * 创建本用例的隔离 SQLite fixture。
 */
function createDatabase(file, sql) {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

/**
 * 验证SQLite 快照保留缺库/缺表状态，只有新窗口读取后来出现的来源。
 */
test("SQLite 快照保留缺库/缺表状态，只有新窗口读取后来出现的来源", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-snapshot-missing-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const session = { sessionId: "target" };
  const missing = await readSessionSupplementSnapshot(home, session);
  createDatabase(
    path.join(home, "thread_history_1.sqlite"),
    "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT); INSERT INTO thread_turns VALUES ('target', 'turn');",
  );
  const old = await readSessionSupplementSnapshot(home, session, {
    revision: missing.supplementRevision,
  });
  assert.equal(old.supplement[0].available, false);
  const beforeTable = await readSessionSupplementSnapshot(home, session);
  createDatabase(
    path.join(home, "thread_history_1.sqlite"),
    "CREATE TABLE thread_items(thread_id TEXT, content TEXT); INSERT INTO thread_items VALUES ('target', 'new');",
  );
  const oldTable = await readSessionSupplementSnapshot(home, session, {
    revision: beforeTable.supplementRevision,
  });
  assert.equal(
    oldTable.supplement[0].tables.find(
      (table) => table.table === "thread_items",
    ).available,
    false,
  );
  assert.equal(
    (
      await readSessionSupplementSnapshot(home, session)
    ).supplement[1].tables.find((table) => table.table === "thread_items")
      .rows[0].content,
    "new",
  );
});

/**
 * 验证SQLite 数据库替换后即使内容相同也拒绝旧快照。
 */
test("SQLite 数据库替换后即使内容相同也拒绝旧快照", async (t) => {
  const home = await mkdtemp(
    path.join(os.tmpdir(), "codex-sqlite-snapshot-replaced-"),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "thread_history_1.sqlite");
  createDatabase(
    file,
    "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT); INSERT INTO thread_turns VALUES ('target', 'turn');",
  );
  const initial = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  const replacement = path.join(home, "replacement.sqlite");
  await writeFile(replacement, await readFile(file));
  await rename(replacement, file);
  await assert.rejects(
    readSessionSupplementSnapshot(
      home,
      { sessionId: "target" },
      { revision: initial.supplementRevision },
    ),
    SupplementRevisionError,
  );
});

/**
 * 验证只读关联支持三种 schema，容错缺表并忽略其他数据库。
 */
test("只读关联支持三种 schema，容错缺表并忽略其他数据库", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "codex-sqlite-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const threadId = "11111111-1111-4111-8111-111111111111";
  const statePath = path.join(home, "state_5.sqlite");
  createDatabase(
    statePath,
    `CREATE TABLE threads(id TEXT PRIMARY KEY, title TEXT); INSERT INTO threads VALUES ('${threadId}', '合成会话');`,
  );
  createDatabase(
    path.join(home, "thread_history_1.sqlite"),
    `
    CREATE TABLE thread_turns(id TEXT PRIMARY KEY, thread_id TEXT, status TEXT);
    CREATE TABLE thread_items(id TEXT PRIMARY KEY, turn_id TEXT, item_type TEXT, content TEXT);
    INSERT INTO thread_turns VALUES ('turn-1', '${threadId}', 'completed');
    INSERT INTO thread_items VALUES ('item-1', 'turn-1', 'message', '合成项');
  `,
  );
  createDatabase(
    path.join(home, "goals_1.sqlite"),
    `CREATE TABLE thread_goals(id TEXT, thread_id TEXT, goal TEXT); INSERT INTO thread_goals VALUES ('goal-1', '${threadId}', '合成目标');`,
  );
  createDatabase(
    path.join(home, "logs_1.sqlite"),
    "CREATE TABLE logs(message TEXT); INSERT INTO logs VALUES ('排除库');",
  );
  const databasePaths = [
    statePath,
    path.join(home, "thread_history_1.sqlite"),
    path.join(home, "goals_1.sqlite"),
    path.join(home, "logs_1.sqlite"),
  ];
  const beforeHashes = new Map(
    await Promise.all(
      databasePaths.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
      ]),
    ),
  );
  const sources = await readSessionSupplement(home, { sessionId: threadId });
  assert.deepEqual(
    sources.map((source) => source.database),
    ["state_5.sqlite", "thread_history_1.sqlite", "goals_1.sqlite"],
  );
  assert.equal(
    sources[0].tables.find((table) => table.table === "threads").rows[0].title,
    "合成会话",
  );
  assert.equal(
    sources[1].tables.find((table) => table.table === "thread_items").rows[0]
      .content,
    "合成项",
  );
  assert.equal(
    sources[2].tables.find((table) => table.table === "thread_goals").rows[0]
      .goal,
    "合成目标",
  );
  for (const [file, hash] of beforeHashes)
    assert.equal(
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
      hash,
      `${path.basename(file)} must remain unchanged`,
    );
});
