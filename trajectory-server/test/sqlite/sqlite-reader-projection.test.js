import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  readSessionSupplement,
  readSessionSupplementSnapshot,
  searchSessionHistory,
  SupplementRevisionError,
} from "../../server-dist/sqlite-reader.js";

async function historyFixture(t, sql) {
  const home = await mkdtemp(path.join(os.tmpdir(), "ctv-sqlite-projection-"));
  const file = path.join(home, "thread_history_1.sqlite");
  const writer = new DatabaseSync(file);
  t.after(async () => {
    writer.close();
    await rm(home, { recursive: true, force: true });
  });
  writer.exec(sql);
  return { home, file, writer };
}

function historyItems(supplement) {
  return supplement
    .find((source) => source.database === "thread_history_1.sqlite")
    .tables.find((table) => table.table === "thread_items");
}

async function fileHash(file) {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

test("同 ordinal 项使用未遮蔽的 rowid 别名稳定分页，旧窗口排除后来追加行", async (t) => {
  const { home, file, writer } = await historyFixture(
    t,
    `
    CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, rowid TEXT, _rowid_ TEXT);
    CREATE TABLE thread_items(turn_id TEXT, rowid TEXT, _rowid_ TEXT, rollout_ordinal INTEGER, content TEXT);
    INSERT INTO thread_turns VALUES ('target', 'turn', 'shadow', 'shadow');
  `,
  );
  const insert = writer.prepare(
    "INSERT INTO thread_items VALUES ('turn', 'shadow', 'shadow', 0, ?)",
  );
  for (let index = 1; index <= 52; index += 1) insert.run(`item-${index}`);
  const initial = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  assert.equal(historyItems(initial.supplement).rows.length, 50);
  assert.equal(historyItems(initial.supplement).rows[49].content, "item-50");
  writer.exec(
    "INSERT INTO thread_items VALUES ('turn', 'shadow', 'shadow', -1, 'new-item')",
  );
  const before = await fileHash(file);
  const page = await readSessionSupplementSnapshot(
    home,
    { sessionId: "target" },
    {
      revision: initial.supplementRevision,
      historyPage: 2,
    },
  );
  assert.deepEqual(
    historyItems(page.supplement).rows.map((row) => row.content),
    ["item-51", "item-52"],
  );
  assert.deepEqual(historyItems(page.supplement).pagination, {
    page: 2,
    pageSize: 50,
    totalRows: 52,
    hasMore: false,
  });
  assert.deepEqual(
    await searchSessionHistory(
      home,
      { sessionId: "target" },
      initial.supplementRevision,
      "item-52",
    ),
    {
      rowIndex: 52,
      page: 2,
      totalRows: 52,
    },
  );
  assert.equal(await fileHash(file), before);
});

test("BLOB 的 JSON 投影与搜索保持一致，原始字节变化使旧版本失效", async (t) => {
  const { home, file, writer } = await historyFixture(
    t,
    `
    CREATE TABLE thread_items(thread_id TEXT, content BLOB);
    INSERT INTO thread_items VALUES ('target', X'00FF07');
  `,
  );
  const before = await fileHash(file);
  const initial = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  const legacy = await readSessionSupplement(home, { sessionId: "target" });
  assert.deepEqual(historyItems(initial.supplement).rows, [
    { thread_id: "target", content: [0, 255, 7] },
  ]);
  assert.deepEqual(historyItems(legacy), historyItems(initial.supplement));
  assert.deepEqual(
    await searchSessionHistory(
      home,
      { sessionId: "target" },
      initial.supplementRevision,
      "0,255,7",
    ),
    {
      rowIndex: 1,
      page: 1,
      totalRows: 1,
    },
  );
  assert.equal(await fileHash(file), before);
  writer.exec("UPDATE thread_items SET content = X'00FF08'");
  await assert.rejects(
    readSessionSupplementSnapshot(
      home,
      { sessionId: "target" },
      {
        revision: initial.supplementRevision,
      },
    ),
    SupplementRevisionError,
  );
});

test("无会话关联列时保留可读原因，并校验后续 schema 变化", async (t) => {
  const { home, writer } = await historyFixture(
    t,
    `
    CREATE TABLE thread_items(content TEXT);
    INSERT INTO thread_items VALUES ('unrelated');
  `,
  );
  const initial = await readSessionSupplementSnapshot(home, {
    sessionId: "target",
  });
  assert.deepEqual(historyItems(initial.supplement), {
    table: "thread_items",
    available: true,
    rows: [],
    reason: "schema has no supported session relation column",
  });
  await assert.rejects(
    searchSessionHistory(
      home,
      { sessionId: "target" },
      initial.supplementRevision,
      "unrelated",
    ),
    {
      message: "schema has no supported session relation column",
    },
  );
  writer.exec("ALTER TABLE thread_items ADD COLUMN extra TEXT");
  await assert.rejects(
    readSessionSupplementSnapshot(
      home,
      { sessionId: "target" },
      {
        revision: initial.supplementRevision,
      },
    ),
    SupplementRevisionError,
  );
});
