import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
  appendFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAppServer } from "../server-dist/index.js";

async function fixture(t, { indirect = false, columns = 0 } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctv-mcp-analysis-"));
  const home = path.join(root, "codex"),
    sqliteHome = path.join(root, "sqlite");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(path.join(home, "archived_sessions"));
  await mkdir(sqliteHome);
  const source = path.join(home, "sessions/main.jsonl");
  const raw =
    [
      JSON.stringify({
        type: "session_meta",
        payload: {
          id: "same-natural",
          cwd: "/synthetic/project",
          timestamp: "2026-11-06T00:00:00Z",
        },
      }),
      ...Array.from({ length: 65 }, (_, i) =>
        JSON.stringify({
          type: "event_msg",
          payload: {
            type: "user_message",
            message: i === 2 ? '"\\😀\n'.repeat(2000) : `line-${i}`,
          },
        }),
      ),
      "{malformed",
      "unknown",
    ].join("\n") + "\n";
  await writeFile(source, raw);
  await writeFile(
    path.join(home, "archived_sessions/duplicate.jsonl"),
    JSON.stringify({
      type: "session_meta",
      payload: { id: "same-natural", cwd: "/synthetic/other" },
    }) + "\n",
  );
  const dbfile = path.join(sqliteHome, "thread_history_1.sqlite");
  const history = new DatabaseSync(dbfile);
  const content = 'tail target 😀"\\\n'.repeat(2200),
    blob = Buffer.from(Array.from({ length: 1900 }, (_, i) => i % 256));
  history.exec(
    `CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER); CREATE TABLE thread_items(${indirect ? "" : "thread_id TEXT,"}turn_id TEXT, rollout_ordinal INTEGER, content TEXT, binary BLOB, large_integer INTEGER, precise REAL, null_column TEXT${Array.from({ length: columns }, (_, i) => `, field_${i} TEXT`).join("")});`,
  );
  history
    .prepare("INSERT INTO thread_turns VALUES (?, ?, ?)")
    .run("same-natural", "turn-1", 1);
  const values = [
    ...(indirect ? [] : ["same-natural"]),
    "turn-1",
    1,
    content,
    blob,
    9223372036854775807n,
    1.2345678901234567,
    null,
    ...Array.from({ length: columns }, (_, i) => `value-${i}`),
  ];
  history
    .prepare(
      `INSERT INTO thread_items VALUES (${values.map(() => "?").join(",")})`,
    )
    .run(...values);
  history.close();
  const state = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
  state.exec("CREATE TABLE threads(id TEXT, title TEXT, cwd TEXT)");
  state
    .prepare("INSERT INTO threads VALUES (?, ?, ?)")
    .run("same-natural", "SQLite title", "/synthetic/sqlite-cwd");
  state.close();
  const goals = new DatabaseSync(path.join(sqliteHome, "goals_1.sqlite"));
  goals.exec(
    "CREATE TABLE thread_goals(thread_id TEXT, content TEXT); INSERT INTO thread_goals VALUES ('same-natural', 'goal')",
  );
  goals.close();
  const app = createAppServer({ home, sqliteHome });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}/api/mcp/sessions`;
  const get = async (ref = "", params = {}) => {
    const response = await fetch(
      base + (ref ? "/" + ref : "") + "?" + new URLSearchParams(params),
    );
    const text = await response.text();
    return {
      status: response.status,
      bytes: Buffer.byteLength(text),
      body: JSON.parse(text),
    };
  };
  const listing = await get();
  assert.equal(listing.status, 200, JSON.stringify(listing.body));
  const session = listing.body.sessions.find((item) => item.archived === false);
  const overview = await get(session.sessionRef, { view: "overview" });
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  const version = (table) =>
    overview.body.sqlite.find((item) => item.table === table).revision;
  const hashes = async () => {
    const result = {};
    for (const dir of [
      home,
      sqliteHome,
      path.join(home, "sessions"),
      path.join(home, "archived_sessions"),
    ]) {
      for (const entry of await readdir(dir, { withFileTypes: true }))
        if (entry.isFile())
          result[path.join(dir, entry.name)] = createHash("sha256")
            .update(await readFile(path.join(dir, entry.name)))
            .digest("hex");
    }
    return result;
  };
  return {
    root,
    home,
    sqliteHome,
    source,
    raw,
    content,
    blob,
    get,
    ref: session.sessionRef,
    overview: overview.body,
    version,
    dbfile,
    hashes,
  };
}

test("MCP列表保留自然ID歧义、cwd精确筛选和签名分页，并拒绝路径和非法预算", async (t) => {
  const f = await fixture(t);
  const before = await f.hashes();
  const result = await f.get("", { sessionId: "same-natural", limit: 1 });
  assert.equal(result.body.total, 2);
  assert.equal(result.body.sessions.length, 1);
  assert.ok(result.body.nextCursor);
  const next = await f.get("", {
    sessionId: "same-natural",
    limit: 1,
    cursor: result.body.nextCursor,
  });
  assert.equal(next.status, 200);
  assert.equal(next.body.nextCursor, null);
  assert.notEqual(
    next.body.sessions[0].sessionRef,
    result.body.sessions[0].sessionRef,
  );
  assert.equal(
    (await f.get("", { q: "different", cursor: result.body.nextCursor }))
      .status,
    400,
  );
  assert.equal((await f.get("", { archived: "only" })).body.total, 1);
  assert.equal(
    (await f.get("", { cwd: "/synthetic/sqlite-cwd" })).body.total,
    2,
  );
  assert.equal((await f.get("", { cwd: "/synthetic/sqlite" })).body.total, 0);
  assert.equal((await f.get("", { maxBytes: 2047 })).status, 400);
  assert.equal(
    (
      await f.get(Buffer.from("../outside").toString("base64url"), {
        view: "overview",
      })
    ).status,
    404,
  );
  assert.deepEqual(await f.hashes(), before);
});

test("MCP轨迹分页从请求行继续且预算内超长行保留stub；raw完整UTF8和JSON预算，搜索不回绕", async (t) => {
  const f = await fixture(t),
    revision = f.overview.rollout.revision;
  const before = await f.hashes();
  let line = 1,
    seen = [],
    oversized = false;
  while (line !== null) {
    const page = await f.get(f.ref, {
      view: "page",
      revision,
      line,
      maxBytes: 2048,
    });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.ok(page.bytes <= 2048);
    assert.equal(page.body.lines[0].lineNumber, line);
    seen.push(...page.body.lines.map((item) => item.lineNumber));
    oversized ||= page.body.lines.some((item) => item.oversized);
    line = page.body.nextLine;
  }
  assert.deepEqual(
    seen,
    Array.from({ length: 68 }, (_, i) => i + 1),
  );
  assert.ok(oversized);
  let offset = 0,
    reconstructed = "";
  while (true) {
    const chunk = await f.get(f.ref, {
      view: "raw",
      revision,
      line: 4,
      offset,
      maxBytes: 2048,
    });
    assert.equal(chunk.status, 200);
    assert.ok(chunk.bytes <= 2048);
    assert.ok(!chunk.body.raw.includes("�"));
    reconstructed += chunk.body.raw;
    if (chunk.body.done) break;
    assert.ok(chunk.body.nextOffset > offset);
    offset = chunk.body.nextOffset;
  }
  assert.equal(reconstructed, f.raw.split("\n")[3]);
  const match = await f.get(f.ref, {
    view: "search",
    revision,
    q: "malformed",
  });
  assert.equal(match.body.lineNumber, 67);
  assert.equal(
    (
      await f.get(f.ref, {
        view: "search",
        revision,
        q: "malformed",
        afterLine: 67,
      })
    ).body.lineNumber,
    null,
  );
  await appendFile(f.source, '{"append":true}\n');
  assert.equal(
    (await f.get(f.ref, { view: "page", revision, line: 67 })).body.rollout
      .totalLines,
    68,
  );
  await writeFile(f.source, '{"changed":true}\n');
  assert.equal(
    (await f.get(f.ref, { view: "page", revision, line: 1 })).status,
    409,
  );
  const after = await f.hashes();
  delete before[f.source];
  delete after[f.source];
  assert.deepEqual(after, before);
});

test("MCP SQLite字段游标不丢列，长文本/blob分块完整，精确标量，旧边界追加可读且改写失效", async (t) => {
  const f = await fixture(t, { columns: 18 }),
    revision = f.version("thread_items");
  assert.ok(revision);
  const before = await f.hashes();
  let cursor,
    fields = [],
    rowRef;
  do {
    const page = await f.get(f.ref, {
      view: "sqlite",
      table: "thread_items",
      revision,
      maxBytes: 2048,
      ...(cursor ? { cursor } : {}),
    });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.ok(page.bytes <= 2048);
    assert.equal(page.body.totalRows, 1);
    fields.push(...page.body.rows.flatMap((row) => row.fields));
    rowRef ??= page.body.rows[0].rowRef;
    cursor = page.body.nextCursor;
  } while (cursor);
  assert.equal(new Set(fields.map((item) => item.name)).size, 26);
  assert.equal(
    fields.find((item) => item.name === "large_integer").value,
    "9223372036854775807",
  );
  assert.equal(
    fields.find((item) => item.name === "precise").value,
    1.2345678901234567,
  );
  assert.equal(fields.find((item) => item.name === "null_column").type, "null");
  for (const [column, expected] of [
    ["content", Buffer.from(f.content)],
    ["binary", f.blob],
    ["large_integer", Buffer.from("9223372036854775807")],
    ["precise", Buffer.from("1.2345678901234567")],
    ["null_column", Buffer.alloc(0)],
  ]) {
    let offset = 0,
      chunks = [];
    while (true) {
      const value = await f.get(f.ref, {
        view: "sqlite-value",
        table: "thread_items",
        revision,
        rowRef,
        column,
        offset,
        maxBytes: 2048,
      });
      assert.equal(value.status, 200, JSON.stringify(value.body));
      assert.ok(value.bytes <= 2048);
      chunks.push(
        Buffer.from(
          value.body.chunk,
          value.body.encoding === "base64" ? "base64" : "utf8",
        ),
      );
      if (value.body.done) break;
      assert.ok(value.body.nextOffset > offset);
      offset = value.body.nextOffset;
    }
    assert.deepEqual(Buffer.concat(chunks), expected);
  }
  const found = await f.get(f.ref, {
    view: "history-search",
    revision,
    q: "tail target",
  });
  assert.equal(found.body.rowIndex, 1);
  assert.equal(
    (
      await f.get(f.ref, {
        view: "history-search",
        revision,
        q: "tail target",
        afterIndex: 1,
      })
    ).body.rowIndex,
    null,
  );
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite-value",
        table: "thread_items",
        revision,
        rowRef,
        column: 'content"; DROP TABLE threads;--',
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "threads", revision })).status,
    409,
  );
  assert.deepEqual(await f.hashes(), before);
  const writer = new DatabaseSync(f.dbfile);
  writer
    .prepare(
      "INSERT INTO thread_items(thread_id,turn_id,rollout_ordinal,content) VALUES (?,?,?,?)",
    )
    .run("same-natural", "turn-1", 0, "new low ordinal");
  writer.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .body.totalRows,
    1,
  );
  const edit = new DatabaseSync(f.dbfile);
  edit.exec(
    "UPDATE thread_items SET content = content || 'changed' WHERE rowid = 1",
  );
  edit.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
});

test("间接turn关联只用原turn与item边界，新turn及低ordinal追加不混入旧版，关联改写失效", async (t) => {
  const f = await fixture(t, { indirect: true }),
    revision = f.version("thread_items");
  assert.ok(revision);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(
    "INSERT INTO thread_turns VALUES ('same-natural', 'turn-new', 0); INSERT INTO thread_items(turn_id, rollout_ordinal, content) VALUES ('turn-new', 0, 'new content');",
  );
  writer.close();
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
  });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(page.body.totalRows, 1);
  const edit = new DatabaseSync(f.dbfile);
  edit.exec("UPDATE thread_turns SET turn_id = 'other' WHERE rowid = 1");
  edit.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
});

test("SQLite修订/rowRef/cursor绑定会话与表；重启、删除、schema变化均明确失败", async (t) => {
  const f = await fixture(t),
    revision = f.version("thread_items");
  const page = await f.get(f.ref, {
    view: "sqlite",
    table: "thread_items",
    revision,
    maxBytes: 2048,
  });
  assert.equal(page.status, 200);
  const rowRef = page.body.rows[0].rowRef;
  const other = (await f.get("", { archived: "only" })).body.sessions[0]
    .sessionRef;
  assert.equal(
    (await f.get(other, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
  assert.equal(
    (
      await f.get(other, {
        view: "sqlite-value",
        table: "thread_items",
        revision,
        rowRef,
        column: "content",
      })
    ).status,
    400,
  );
  const forged = rowRef.slice(0, -1) + (rowRef.endsWith("A") ? "B" : "A");
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite-value",
        table: "thread_items",
        revision,
        rowRef: forged,
        column: "content",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_items",
        revision: "invalid",
      })
    ).status,
    409,
  );
  if (page.body.nextCursor)
    assert.equal(
      (
        await f.get(f.ref, {
          view: "sqlite",
          table: "thread_items",
          revision,
          cursor: page.body.nextCursor + "x",
        })
      ).status,
      400,
    );
  const fresh = createAppServer({ home: f.home, sqliteHome: f.sqliteHome });
  await new Promise((resolve) => fresh.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${fresh.address().port}/api/mcp/sessions/${f.ref}?` +
        new URLSearchParams({
          view: "sqlite",
          table: "thread_items",
          revision,
        }),
    );
    assert.equal(response.status, 409);
  } finally {
    await new Promise((resolve) => fresh.close(resolve));
  }
  const writer = new DatabaseSync(f.dbfile);
  writer.exec("DELETE FROM thread_items WHERE rowid = 1");
  writer.close();
  assert.equal(
    (await f.get(f.ref, { view: "sqlite", table: "thread_items", revision }))
      .status,
    409,
  );
  const current = await f.get(f.ref, { view: "overview" });
  const turns = current.body.sqlite.find(
    (item) => item.table === "thread_turns",
  ).revision;
  const alter = new DatabaseSync(f.dbfile);
  alter.exec("ALTER TABLE thread_turns ADD COLUMN extra TEXT");
  alter.close();
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_turns",
        revision: turns,
      })
    ).status,
    409,
  );
});

test("SQLite缺失/schema漂移降级不阻断JSONL；summary投影在SQLite内舍弃巨大BLOB元数据", async (t) => {
  const f = await fixture(t);
  const { readAnalysisThreadSummaries } =
    await import("../server-dist/analysis-sqlite.js");
  const metadata = new DatabaseSync(path.join(f.sqliteHome, "state_5.sqlite"));
  metadata.exec(
    "ALTER TABLE threads ADD COLUMN preview; ALTER TABLE threads ADD COLUMN updated_at; UPDATE threads SET title=zeroblob(2000000), preview=zeroblob(2000000), cwd=zeroblob(2000000), updated_at=zeroblob(2000000)",
  );
  metadata.close();
  const summaries = await readAnalysisThreadSummaries(
    [{ sessionId: "same-natural" }],
    { codexHome: f.home, sqliteHome: f.sqliteHome },
  );
  assert.equal(summaries.get("same-natural").title, null);
  assert.equal(summaries.get("same-natural").cwd, null);
  assert.equal(summaries.get("same-natural").preview, null);
  assert.equal(summaries.get("same-natural").updated_at, null);
  const before = await f.hashes();
  const list = await f.get();
  assert.equal(list.status, 200);
  assert.ok(list.bytes < 2048);
  assert.equal(
    list.body.sessions.find((item) => !item.archived).cwd,
    "/synthetic/project",
  );
  await rm(f.dbfile);
  const overview = await f.get(f.ref, { view: "overview" });
  assert.equal(overview.status, 200);
  assert.equal(
    overview.body.sqlite.find((item) => item.table === "thread_items")
      .available,
    false,
  );
  assert.ok(overview.body.rollout.totalLines > 0);
  assert.equal(
    (
      await f.get(f.ref, {
        view: "sqlite",
        table: "thread_items",
        revision: f.version("thread_items"),
      })
    ).status,
    503,
  );
  const drift = new DatabaseSync(f.dbfile);
  drift.exec(
    "CREATE TABLE thread_items(unrelated TEXT); CREATE TABLE thread_turns(unrelated TEXT)",
  );
  drift.close();
  const degraded = await f.get(f.ref, { view: "overview" });
  assert.equal(degraded.status, 200);
  assert.equal(
    degraded.body.sqlite.find((item) => item.table === "thread_items")
      .available,
    false,
  );
  const after = await f.hashes();
  delete before[f.dbfile];
  delete after[f.dbfile];
  assert.deepEqual(after, before);
});

test("SQLite全部固定来源均使用独立版本，非历史表也能字段分页和全文读取", async (t) => {
  const f = await fixture(t),
    before = await f.hashes();
  for (const table of ["threads", "thread_turns", "thread_goals"]) {
    const revision = f.version(table);
    assert.ok(revision);
    const page = await f.get(f.ref, {
      view: "sqlite",
      table,
      revision,
      maxBytes: 2048,
    });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.equal(page.body.rows.length, 1);
    for (const field of page.body.rows[0].fields) {
      const value = await f.get(f.ref, {
        view: "sqlite-value",
        table,
        revision,
        rowRef: page.body.rows[0].rowRef,
        column: field.name,
        maxBytes: 2048,
      });
      assert.equal(value.status, 200);
      assert.equal(value.body.done, true);
    }
  }
  assert.deepEqual(await f.hashes(), before);
});

test("列表搜索在SQLite中匹配完整标题的截断后缀，超预算完整cwd返回413而不误用JSONL cwd", async (t) => {
  const f = await fixture(t);
  const metadata = new DatabaseSync(path.join(f.sqliteHome, "state_5.sqlite"));
  metadata
    .prepare("UPDATE threads SET title = ?")
    .run("x".repeat(10000) + "hidden-title-suffix");
  metadata.close();
  const match = await f.get("", { q: "hidden-title-suffix" });
  assert.equal(match.status, 200);
  assert.equal(match.body.total, 2);
  assert.ok(match.body.sessions.every((item) => item.title.length <= 256));
  assert.equal((await f.get("", { q: "" })).body.total, 2);
  const huge = new DatabaseSync(path.join(f.sqliteHome, "state_5.sqlite"));
  huge.prepare("UPDATE threads SET cwd = ?").run("/" + "x".repeat(70000));
  huge.close();
  const unavailable = await f.get();
  assert.equal(unavailable.status, 413);
  assert.equal(unavailable.body.code, "budget_too_small");
});

test("只读POST查询支持长列名和完整cwd，并拒绝超限、未知路由及非法正文", async (t) => {
  const f = await fixture(t);
  const column = "名".repeat(2000);
  const writer = new DatabaseSync(f.dbfile);
  writer.exec(`ALTER TABLE thread_items ADD COLUMN "${column}" TEXT`);
  writer
    .prepare(`UPDATE thread_items SET "${column}" = ?`)
    .run("wide column 😀value");
  writer.close();
  const app = createAppServer({ home: f.home, sqliteHome: f.sqliteHome });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const base = `http://127.0.0.1:${app.address().port}`;
  const before = await f.hashes();
  const post = async (
    body,
    {
      type = "application/json",
      route = "/api/mcp/query",
      method = "POST",
    } = {},
  ) => {
    const response = await fetch(base + route, {
      method,
      headers: { "content-type": type },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  const overview = JSON.parse(
    (await post({ sessionRef: f.ref, params: { view: "overview" } })).text,
  );
  const revision = overview.sqlite.find(
    (item) => item.table === "thread_items",
  ).revision;
  const page = JSON.parse(
    (
      await post({
        sessionRef: f.ref,
        params: {
          view: "sqlite",
          table: "thread_items",
          revision,
          maxBytes: "65536",
        },
      })
    ).text,
  );
  assert.ok(page.rows[0].fields.some((field) => field.name === column));
  const read = await post({
    sessionRef: f.ref,
    params: {
      view: "sqlite-value",
      table: "thread_items",
      revision,
      rowRef: page.rows[0].rowRef,
      column,
      maxBytes: "65536",
    },
  });
  assert.equal(read.status, 200, read.text);
  assert.equal(JSON.parse(read.text).chunk, "wide column 😀value");
  assert.equal(
    JSON.parse((await post({ params: { cwd: "/synthetic/sqlite-cwd" } })).text)
      .total,
    2,
  );
  assert.equal((await post("{bad")).status, 400);
  assert.equal((await post(" ".repeat(512 * 1024 + 1))).status, 413);
  assert.equal(
    (await post({ params: {} }, { type: "text/plain" })).status,
    415,
  );
  for (const body of [
    null,
    [],
    {},
    { params: [] },
    { params: { limit: 3 } },
    { params: { path: "/etc/passwd" } },
    { path: "/api/sessions", params: {} },
    { url: "http://example.com", params: {} },
    { sessionRef: "../outside", params: {} },
    {
      params: Object.fromEntries(
        Array.from({ length: 17 }, (_, i) => ["a" + i, "v"]),
      ),
    },
  ])
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  assert.equal(
    (await post({ params: {} }, { route: "/api/mcp/query?path=anything" }))
      .status,
    400,
  );
  assert.equal(
    (await post({ params: {} }, { route: "/api/sessions" })).status,
    405,
  );
  assert.equal((await post({ params: {} }, { method: "PUT" })).status, 405);
  assert.equal((await fetch(base + "/api/mcp/query")).status, 404);
  const { request } = await import("node:http");
  const chunkedStatus = await new Promise((resolve, reject) => {
    const upload = request(
      base + "/api/mcp/query",
      { method: "POST", headers: { "content-type": "application/json" } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    upload.on("error", reject);
    upload.write(" ".repeat(512 * 1024));
    upload.end("x");
  });
  assert.equal(chunkedStatus, 413);
  await new Promise((resolve) => {
    const upload = request(base + "/api/mcp/query", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    upload.on("error", () => resolve());
    upload.write('{"params":');
    upload.destroy();
  });
  assert.equal((await fetch(base + "/api/mcp/sessions")).status, 200);
  assert.deepEqual(await f.hashes(), before);
});
