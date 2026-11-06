import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { createAppServer } from "../server-dist/index.js";
import {
  parseTypeFilters,
  jsonlFilterType,
  sqliteFilterTypeSql,
} from "../server-dist/analysis-filters.js";

async function fixture(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), "ctv-mcp-filter-"));
  await mkdir(path.join(home, "sessions"));
  const lines = Array.from({ length: 620 }, () =>
    JSON.stringify({
      type: "event_msg",
      payload: { type: "future_event", content: "needle" },
    }),
  );
  lines[0] = JSON.stringify({
    type: "session_meta",
    payload: { id: "filter-thread" },
  });
  lines[299] = JSON.stringify({
    type: "event_msg",
    payload: { type: "user_message", message: "needle user" },
  });
  lines[399] = "x".repeat(70000) + "needle oversized";
  lines[549] = JSON.stringify({
    type: "response_item",
    payload: {
      type: "message",
      role: "assistant",
      content: "needle assistant",
    },
  });
  lines[619] = "";
  lines.push("{broken needle");
  await writeFile(
    path.join(home, "sessions/synthetic.jsonl"),
    lines.join("\n") + "\n",
  );
  const dbfile = path.join(home, "thread_history_1.sqlite");
  const writer = new DatabaseSync(dbfile);
  writer.exec(
    "CREATE TABLE thread_items(thread_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT,content TEXT); CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT)",
  );
  const insert = writer.prepare("INSERT INTO thread_items VALUES (?,?,?,?,?)");
  writer.exec("BEGIN");
  for (let i = 1; i <= 620; i += 1)
    insert.run(
      "filter-thread",
      i,
      "userMessage",
      JSON.stringify({ type: i === 550 ? "userMessage" : "agentMessage" }),
      "needle " + i,
    );
  writer.exec("COMMIT");
  writer.close();
  const app = createAppServer({ home });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await rm(home, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const get = async (ref, params) => {
    const response = await fetch(
      base +
        "/api/mcp/sessions" +
        (ref ? "/" + ref : "") +
        "?" +
        new URLSearchParams(params),
    );
    const text = await response.text();
    return {
      status: response.status,
      body: JSON.parse(text),
      bytes: Buffer.byteLength(text),
    };
  };
  const list = await get("", {}),
    ref = list.body.sessions[0].sessionRef;
  const overview = (await get(ref, { view: "overview" })).body;
  const hashes = async () => {
    const result = {};
    for (const directory of [home, path.join(home, "sessions")])
      for (const entry of await readdir(directory, { withFileTypes: true }))
        if (entry.isFile())
          result[path.join(directory, entry.name)] = createHash("sha256")
            .update(await readFile(path.join(directory, entry.name)))
            .digest("hex");
    return result;
  };
  return {
    home,
    dbfile,
    get,
    ref,
    revision: overview.rollout.revision,
    sqliteRevision: overview.sqlite.find(
      (item) => item.table === "thread_items",
    ).revision,
    hashes,
    lines,
  };
}

test("类型树显式展开不依赖路径前缀；include空、exclude优先、未知键严格校验", () => {
  const parse = (include, exclude, source = "jsonl") =>
    parseTypeFilters(
      new URL(
        "http://127.0.0.1/?" +
          new URLSearchParams({
            ...(include === undefined
              ? {}
              : { includeTypes: JSON.stringify(include) }),
            ...(exclude === undefined
              ? {}
              : { excludeTypes: JSON.stringify(exclude) }),
          }),
      ),
      source,
    );
  assert.equal(parse(undefined, undefined), undefined);
  assert.deepEqual(
    [...parse(["event/lifecycle"], ["event/turn-start"]).effective],
    ["event/item-completed"],
  );
  assert.equal(
    parse(["event/context"], []).effective.has("event/world-state"),
    true,
  );
  assert.equal(parse([], []).effective.size, 0);
  assert.throws(
    () => parse(Array(65).fill("user"), []),
    (error) => error.code === "invalid_input",
  );
  assert.deepEqual(
    [...parse(["tools"], ["calls"], "sqlite").effective].sort(),
    ["commandExecution", "fileChange", "functionCallOutput"].sort(),
  );
  assert.equal(
    parse(["user", "user", "user/event"], []).metadata.includeTypes.join(","),
    "user,user/event",
  );
  for (const value of [["unknown"], ["__proto__"], [3], "user", null])
    assert.throws(
      () => parse(value, []),
      (error) => error.code === "invalid_input",
    );
});

test("JSONL过滤跨物理页且稀疏空窗口保留继续位置；全文搜索同过滤并不提前结束", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const params = {
    view: "page",
    revision: f.revision,
    includeTypes: '["user"]',
    limit: 1,
  };
  const empty = await f.get(f.ref, params);
  assert.equal(empty.status, 200);
  assert.equal(empty.body.lines.length, 0);
  assert.equal(empty.body.nextLine, 257);
  assert.equal(empty.body.done, false);
  assert.deepEqual(empty.body.scan, {
    scanned: 256,
    scanLimit: 256,
    scanLimited: true,
  });
  const match = await f.get(f.ref, { ...params, line: empty.body.nextLine });
  assert.equal(match.body.lines[0].lineNumber, 300);
  assert.equal(match.body.lines[0].filterType, "user/event");
  assert.equal(match.body.nextLine, 301);
  const end = await f.get(f.ref, { ...params, includeTypes: "[]", line: 513 });
  assert.equal(end.body.done, true);
  assert.equal(end.body.nextLine, null);
  const search = {
    view: "search",
    revision: f.revision,
    includeTypes: '["user"]',
    q: "needle",
  };
  const first = await f.get(f.ref, search);
  assert.equal(first.body.lineNumber, null);
  assert.equal(first.body.done, false);
  assert.equal(first.body.nextAfterLine, 256);
  const found = await f.get(f.ref, {
    ...search,
    afterLine: first.body.nextAfterLine,
  });
  assert.equal(found.body.lineNumber, 300);
  assert.equal(found.body.filterType, "user/event");
  assert.equal(found.body.nextAfterLine, 300);
  const oversized = await f.get(f.ref, {
    ...search,
    includeTypes: '["oversized"]',
    afterLine: 350,
    q: "needle oversized",
  });
  assert.equal(oversized.body.lineNumber, 400);
  assert.equal(oversized.body.filterType, "oversized");
  const invalid = await f.get(f.ref, {
    ...params,
    includeTypes: '["empty","invalid"]',
    line: 600,
    limit: 32,
  });
  assert.deepEqual(
    invalid.body.lines.map((line) => [line.lineNumber, line.filterType]),
    [
      [620, "empty"],
      [621, "invalid"],
    ],
  );
  const all = await f.get(f.ref, {
    view: "page",
    revision: f.revision,
    line: 295,
  });
  assert.equal(all.body.lines[0].lineNumber, 295);
  assert.equal(all.body.nextLine, 321);
  assert.ok(
    all.body.lines.every((line) => typeof line.filterType === "string"),
  );
  assert.equal(
    (await f.get(f.ref, { ...params, includeTypes: '["typo"]' })).status,
    400,
  );
  assert.deepEqual(await f.hashes(), before);
});

test("SQLite过滤500原行扫描保留rowIndex/字段游标，搜索同过滤且游标不可跨筛选复用", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  const params = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["userMessage"]',
    maxBytes: 4096,
  };
  const empty = await f.get(f.ref, params);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.body.rows.length, 0);
  assert.ok(empty.body.nextCursor);
  assert.deepEqual(empty.body.scan, {
    scanned: 500,
    scanLimit: 500,
    scanLimited: true,
  });
  const match = await f.get(f.ref, {
    ...params,
    cursor: empty.body.nextCursor,
  });
  assert.equal(match.status, 200);
  assert.equal(match.body.rows[0].rowIndex, 550);
  assert.equal(match.body.rows[0].filterType, "userMessage");
  assert.equal(match.body.totalRows, 620);
  assert.equal(match.body.nextCursor, null);
  assert.equal(
    (
      await f.get(f.ref, {
        ...params,
        includeTypes: '["agentMessage"]',
        cursor: empty.body.nextCursor,
      })
    ).status,
    400,
  );
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
  };
  const first = await f.get(f.ref, search);
  assert.equal(first.body.rowIndex, null);
  assert.equal(first.body.done, false);
  assert.equal(first.body.nextAfterIndex, 500);
  const found = await f.get(f.ref, {
    ...search,
    afterIndex: first.body.nextAfterIndex,
  });
  assert.equal(found.body.rowIndex, 550);
  assert.equal(found.body.filterType, "userMessage");
  assert.equal(found.body.nextAfterIndex, 550);
  const end = await f.get(f.ref, {
    ...search,
    afterIndex: found.body.nextAfterIndex,
  });
  assert.equal(end.body.rowIndex, null);
  assert.equal(end.body.done, true);
  assert.equal(end.body.nextAfterIndex, 620);
  const raw = await f.get(f.ref, {
    view: "sqlite-value",
    table: "thread_items",
    revision: f.sqliteRevision,
    rowRef: match.body.rows[0].rowRef,
    column: "content",
  });
  assert.equal(raw.body.chunk, "needle 550");
  assert.equal(
    (
      await f.get(f.ref, {
        ...params,
        table: "thread_turns",
        includeTypes: "[]",
      })
    ).status,
    400,
  );
  const all = await f.get(f.ref, {
    ...params,
    includeTypes: '["messages","reasoning","tools","other"]',
    limit: 1,
  });
  assert.ok(all.body.nextCursor);
  const equivalent = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    cursor: all.body.nextCursor,
    limit: 1,
  });
  assert.equal(equivalent.status, 200, JSON.stringify(equivalent.body));
  const old = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    limit: 1,
  });
  assert.equal(
    (
      await f.get(f.ref, {
        ...params,
        includeTypes: '["messages","reasoning","tools","other"]',
        cursor: old.body.nextCursor,
      })
    ).status,
    200,
  );
  assert.deepEqual(await f.hashes(), before);
});

test("SQLite payload末type优先规则处理重复键、坏JSON与超长JSON尾部，不在Node装载全文", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE thread_items(item_type TEXT,item_json)");
  const insert = db.prepare("INSERT INTO thread_items VALUES(?,?)");
  const cases = [
    [
      "userMessage",
      '{"type":"userMessage","type":"agentMessage"}',
      "agentMessage",
    ],
    ["userMessage", '{"type":"agentMessage","type":""}', "userMessage"],
    ["userMessage", '{"type":"agentMessage","type":null}', "userMessage"],
    ["userMessage", '{"type":"agentMessage","type":"future"}', "other"],
    ["userMessage", '{"type":"\\u0000x"}', "other"],
    ["userMessage", '{"type":"\\u0000"}', "other"],
    [
      "userMessage",
      '{"type":"agentMessage","ty\\u0070e":"reasoning"}',
      "reasoning",
    ],
    ["userMessage", "{broken", "userMessage"],
    ["userMessage", "[]", "userMessage"],
    [
      "unknown",
      '{"padding":"' + "x".repeat(300000) + '","type":"mcpToolCall"}',
      "mcpToolCall",
    ],
  ];
  for (const [row, payload] of cases) insert.run(row, payload);
  try {
    assert.deepEqual(
      db
        .prepare(
          `SELECT ${sqliteFilterTypeSql(["item_type", "item_json"])} AS type FROM thread_items ORDER BY rowid`,
        )
        .all()
        .map((row) => row.type),
      cases.map((item) => item[2]),
    );
  } finally {
    db.close();
  }
});

test("JSONL分类保留原始keyed顺序、primitive事件、空/损坏与受限结构", () => {
  const type = (raw) =>
    jsonlFilterType({
      lineNumber: 1,
      raw,
      byteLength: Buffer.byteLength(raw),
      oversized: false,
    });
  assert.equal(type("null"), "event/other");
  assert.equal(type("[]"), "event/other");
  assert.equal(type(""), "empty");
  assert.equal(type(" "), "invalid");
  assert.equal(
    type('{"type":"event_msg","payload":{"turn_id":"t","user_message":{}}}'),
    "event/other",
  );
  assert.equal(
    type('{"type":"event_msg","payload":{"user_message":{},"turn_id":"t"}}'),
    "user/event",
  );
  assert.equal(
    type(
      JSON.stringify({
        type: "response_item",
        payload: { type: "function_call", name: {} },
      }),
    ),
    "oversized",
  );
  let nested = {};
  for (let i = 0; i < 40; i += 1) nested = { nested };
  assert.equal(
    type(JSON.stringify({ type: "event_msg", payload: nested })),
    "oversized",
  );
});

test("SQLite JSON1拒绝的1100/15000层合法payload用流式回退，分页/搜索过滤均保持末type优先", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec("DELETE FROM thread_items");
  const insert = writer.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
  const deep = (depth) => "[".repeat(depth) + "0" + "]".repeat(depth);
  const payloads = [
    '{"deep":' + deep(1100) + ',"type":"agentMessage"}',
    '{"padding":"' +
      "x".repeat(150000) +
      '","deep":' +
      deep(1100) +
      ',"type":"reasoning"}',
    '{"deep":' + deep(15000) + ',"type":"userMessage","type":"mcpToolCall"}',
    '{"deep":' + deep(1100) + ',"type":"reasoning"} broken tail',
  ];
  payloads.forEach((payload, index) =>
    insert.run(
      "filter-thread",
      index + 1,
      "userMessage",
      payload,
      "deep needle " + index,
    ),
  );
  writer.close();
  const before = await f.hashes();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    limit: 5,
    maxBytes: 65536,
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.deepEqual(
    page.body.rows.map((row) => row.filterType),
    ["agentMessage", "reasoning", "mcpToolCall", "userMessage"],
  );
  const filtered = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    includeTypes: '["calls"]',
  });
  assert.equal(filtered.status, 200);
  assert.deepEqual(
    filtered.body.rows.map((row) => row.rowIndex),
    [3],
  );
  const search = await f.get(f.ref, {
    view: "history-search",
    revision,
    q: "deep needle",
    includeTypes: '["reasoning"]',
  });
  assert.equal(search.body.rowIndex, 2);
  assert.equal(search.body.filterType, "reasoning");
  const noFilterSearch = await f.get(f.ref, {
    view: "history-search",
    revision,
    q: "deep needle",
  });
  assert.equal(noFilterSearch.body.filterType, "agentMessage");
  assert.deepEqual(await f.hashes(), before);
});

test("空TEXT/item_json与空BLOB可正常分页及offset0全文读取，不被误判stale", async (t) => {
  const f = await fixture(t);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(
    "DELETE FROM thread_items; ALTER TABLE thread_items ADD COLUMN binary BLOB",
  );
  writer
    .prepare(
      "INSERT INTO thread_items(thread_id,rollout_ordinal,item_type,item_json,content,binary) VALUES (?,?,?,?,?,?)",
    )
    .run("filter-thread", 1, "userMessage", "", "", Buffer.alloc(0));
  writer.close();
  const before = await f.hashes();
  const overview = (await f.get(f.ref, { view: "overview" })).body;
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    includeTypes: '["userMessage"]',
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(page.body.rows[0].filterType, "userMessage");
  const rowRef = page.body.rows[0].rowRef;
  for (const [column, type] of [
    ["item_json", "text"],
    ["content", "text"],
    ["binary", "blob"],
  ]) {
    const field = page.body.rows[0].fields.find(
      (field) => field.name === column,
    );
    assert.equal(field.type, type);
    assert.equal(field.byteLength, 0);
    assert.equal(field.value, "");
    assert.equal(field.truncated, false);
    const value = await f.get(f.ref, {
      view: "sqlite-value",
      table: "thread_items",
      revision,
      rowRef,
      column,
      offset: 0,
    });
    assert.equal(value.status, 200, JSON.stringify(value.body));
    assert.equal(value.body.byteLength, 0);
    assert.equal(value.body.chunk, "");
    assert.equal(value.body.nextOffset, 0);
    assert.equal(value.body.done, true);
  }
  assert.deepEqual(await f.hashes(), before);
});

test("SQLite搜索readCursor直达原匹配行，末行done不丢结果且绑定来源/版本/有效筛选", async (t) => {
  const f = await fixture(t);
  await writeFile(
    path.join(f.home, "sessions/other.jsonl"),
    JSON.stringify({
      type: "session_meta",
      payload: { id: "other-filter-thread" },
    }) + "\n",
  );
  const other = (await f.get("", {})).body.sessions.find(
    (session) => session.sessionId === "other-filter-thread",
  );
  const before = await f.hashes();
  const search = {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle",
    includeTypes: '["userMessage"]',
    afterIndex: 500,
  };
  const found = await f.get(f.ref, search);
  assert.equal(found.status, 200);
  assert.equal(found.body.rowIndex, 550);
  assert.equal(found.body.done, false);
  assert.ok(found.body.readCursor);
  const page = {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["messages"]',
    excludeTypes: '["agentMessage"]',
    cursor: found.body.readCursor,
    limit: 1,
  };
  const matched = await f.get(f.ref, page);
  assert.equal(matched.status, 200, JSON.stringify(matched.body));
  assert.equal(matched.body.rows[0].rowIndex, 550);
  assert.equal(matched.body.rows[0].filterType, "userMessage");
  assert.equal(
    (
      await f.get(f.ref, {
        ...page,
        includeTypes: '["agentMessage"]',
        excludeTypes: "[]",
      })
    ).status,
    400,
  );
  assert.equal((await f.get(other.sessionRef, page)).status, 400);
  assert.equal(
    (await f.get(f.ref, { ...page, revision: "different-revision" })).status,
    400,
  );
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_turns",
        revision: f.sqliteRevision,
        cursor: found.body.readCursor,
      })
    ).status,
    400,
  );
  const last = await f.get(f.ref, {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle 620",
  });
  assert.equal(last.body.rowIndex, 620);
  assert.equal(last.body.done, true);
  assert.ok(last.body.readCursor);
  const lastPage = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    cursor: last.body.readCursor,
    limit: 1,
  });
  assert.equal(lastPage.status, 200);
  assert.equal(lastPage.body.rows[0].rowIndex, 620);
  assert.equal(lastPage.body.nextCursor, null);
  const filteredLast = await f.get(f.ref, {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "needle 620",
    includeTypes: '["agentMessage"]',
    afterIndex: 600,
  });
  assert.equal(filteredLast.body.rowIndex, 620);
  assert.equal(filteredLast.body.done, true);
  assert.ok(filteredLast.body.readCursor);
  const filteredLastPage = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision: f.sqliteRevision,
    includeTypes: '["agentMessage"]',
    cursor: filteredLast.body.readCursor,
    limit: 1,
  });
  assert.equal(filteredLastPage.status, 200);
  assert.equal(filteredLastPage.body.rows[0].rowIndex, 620);
  const absent = await f.get(f.ref, { ...search, afterIndex: 620 });
  assert.equal(absent.body.rowIndex, null);
  assert.equal(Object.hasOwn(absent.body, "readCursor"), false);
  const missing = await f.get(f.ref, {
    view: "history-search",
    revision: f.sqliteRevision,
    q: "not present",
  });
  assert.equal(Object.hasOwn(missing.body, "readCursor"), false);
  assert.deepEqual(await f.hashes(), before);
});
