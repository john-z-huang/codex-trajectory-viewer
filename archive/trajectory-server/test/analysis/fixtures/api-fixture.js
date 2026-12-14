/**
 * 准备 analysis API 测试的隔离数据、回环请求与资源清理。
 */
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
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAppServer } from "../../../server-dist/index.js";
/**
 * 建立本用例的合成 rollout，不接入真实会话。
 */
async function createRollouts(home) {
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
  return { source, raw };
}
/**
 * 建立隔离历史表及长字段测试数据。
 */
function createHistory(sqliteHome, { indirect, columns }) {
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
  return { dbfile, content, blob };
}
/**
 * 建立隔离的线程与目标补充数据。
 */
function createMetadata(sqliteHome) {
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
}
/**
 * 创建仅指向本次回环测试服务的读取客户端。
 */
function getClient(base) {
  /**
   * 请求本次隔离服务并保留 HTTP 状态供断言。
   */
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
  return get;
}
/**
 * 启动本次测试专用回环服务并注册清理。
 */
async function serveFixture(t, { root, home, sqliteHome }) {
  const app = createAppServer({ home, sqliteHome });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}/api/mcp/sessions`;
  return { base, get: getClient(base) };
}
/**
 * 记录合成源文件哈希以验证读取没有写入。
 */
async function hashSourceFiles({ home, sqliteHome }) {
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
}
/**
 * 准备隔离数据、读取服务和用例清理边界。
 */
export async function fixture(t, { indirect = false, columns = 0 } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctv-mcp-analysis-"));
  const home = path.join(root, "codex"),
    sqliteHome = path.join(root, "sqlite");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(path.join(home, "archived_sessions"));
  await mkdir(sqliteHome);
  const paths = { root, home, sqliteHome };
  const rollout = await createRollouts(home);
  const history = createHistory(sqliteHome, { indirect, columns });
  createMetadata(sqliteHome);
  const { base, get } = await serveFixture(t, paths);
  const listing = await get();
  assert.equal(listing.status, 200, JSON.stringify(listing.body));
  const session = listing.body.sessions.find((item) => item.archived === false);
  const overview = await get(session.sessionRef, { view: "overview" });
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  /**
   * 从当前合成会话概览中取得指定表版本。
   */
  const version = (table) =>
    overview.body.sqlite.find((item) => item.table === table).revision;
  return {
    ...paths,
    ...rollout,
    ...history,
    base,
    get,
    ref: session.sessionRef,
    overview: overview.body,
    version,
    /**
     * 计算合成来源文件摘要，供读取前后对比。
     */
    hashes: () => hashSourceFiles(paths),
  };
}
