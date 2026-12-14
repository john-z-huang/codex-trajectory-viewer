/**
 * 准备 analysis API 测试的隔离数据、回环请求与资源清理。
 */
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
import { createAppServer } from "../../../server-dist/index.js";
/**
 * 建立含稀疏目标类型的合成物理行数据。
 */
async function createSparseRollout(home) {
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
  return lines;
}
/**
 * 建立用于跨扫描窗筛选的合成历史行。
 */
function createSparseHistory(home) {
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
  return dbfile;
}
/**
 * 创建仅指向本次回环测试服务的读取客户端。
 */
function getClient(base) {
  /**
   * 请求本次隔离服务并保留 HTTP 状态供断言。
   */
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
  return get;
}
/**
 * 启动本次测试专用回环服务并注册清理。
 */
async function serveFixture(t, home) {
  const app = createAppServer({ home, sqliteHome: home });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await rm(home, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  return { base, get: getClient(base) };
}
/**
 * 记录合成源文件哈希以验证读取没有写入。
 */
async function hashSourceFiles(home) {
  const result = {};
  for (const directory of [home, path.join(home, "sessions")])
    for (const entry of await readdir(directory, { withFileTypes: true }))
      if (entry.isFile())
        result[path.join(directory, entry.name)] = createHash("sha256")
          .update(await readFile(path.join(directory, entry.name)))
          .digest("hex");
  return result;
}
/**
 * 准备隔离数据、读取服务和用例清理边界。
 */
export async function fixture(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), "ctv-mcp-filter-"));
  await mkdir(path.join(home, "sessions"));
  const lines = await createSparseRollout(home);
  const dbfile = createSparseHistory(home);
  const { base, get } = await serveFixture(t, home);
  const list = await get("", {}),
    ref = list.body.sessions[0].sessionRef;
  const overview = (await get(ref, { view: "overview" })).body;
  return {
    home,
    dbfile,
    base,
    get,
    ref,
    revision: overview.rollout.revision,
    sqliteRevision: overview.sqlite.find(
      (item) => item.table === "thread_items",
    ).revision,
    /**
     * 计算合成来源文件摘要，供读取前后对比。
     */
    hashes: () => hashSourceFiles(home),
    lines,
  };
}
