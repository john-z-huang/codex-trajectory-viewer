import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { connectSource } from "./stdio-source.js";

async function createRollout(home) {
  const rawLine = JSON.stringify({
    type: "event_msg",
    payload: {
      type: "agent_message",
      turn_id: "turn-1",
      message: '真😀"\\\n'.repeat(3000),
    },
  });
  const source = path.join(home, "sessions/synthetic.jsonl");
  await writeFile(
    source,
    [
      JSON.stringify({
        type: "session_meta",
        payload: { id: "sdk-synthetic", cwd: "/synthetic/sdk" },
      }),
      JSON.stringify({
        type: "event_msg",
        payload: { user_message: { message: "keyed match" } },
      }),
      rawLine,
      "{broken",
      "",
    ].join("\n"),
  );
  return rawLine;
}

function createSqlite(sqliteHome) {
  const state = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
  state.exec(
    "CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT); INSERT INTO threads VALUES ('sdk-synthetic','SDK synthetic','/synthetic/sdk')",
  );
  state.close();
  const history = new DatabaseSync(
    path.join(sqliteHome, "thread_history_1.sqlite"),
  );
  // Keep WAL and SHM live throughout all reads. Only this fixture writer opens the source.
  history.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT); CREATE TABLE thread_items(turn_id TEXT,rollout_ordinal INTEGER,content TEXT,binary BLOB); INSERT INTO thread_turns VALUES ('sdk-synthetic','turn-1');",
  );
  const content = 'SQLite needle 😀"\\\n'.repeat(1400),
    blob = Buffer.from(Array.from({ length: 8000 }, (_, i) => i % 256));
  history
    .prepare("INSERT INTO thread_items VALUES(?,?,?,?)")
    .run("turn-1", 1, content, blob);
  const goals = new DatabaseSync(path.join(sqliteHome, "goals_1.sqlite"));
  goals.exec(
    "CREATE TABLE thread_goals(thread_id TEXT,content TEXT); INSERT INTO thread_goals VALUES('sdk-synthetic','goal')",
  );
  goals.close();
  return { history, content, blob };
}

export async function fixture(t) {
  const temp = await mkdtemp(
    path.join(os.tmpdir(), "ctv-mcp-sdk-integration-"),
  );
  const home = path.join(temp, "codex"),
    sqliteHome = path.join(temp, "sqlite");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(sqliteHome);
  const rawLine = await createRollout(home);
  const { history, content, blob } = createSqlite(sqliteHome);
  // 先关闭本次客户端和服务，再关闭 fixture writer 并清理合成来源。
  const cleanup = () => {
    history.close();
    return rm(temp, { recursive: true, force: true });
  };
  const connection = await connectSource(t, { home, sqliteHome, cleanup });
  const overview = await connection.call("get_session", {
    sessionId: "sdk-synthetic",
    maxBytes: 16384,
  });
  return {
    ...connection,
    get stderr() {
      return connection.stderr;
    },
    rawLine,
    content,
    blob,
    overview,
    ref: overview.session.sessionRef,
    revision: overview.rollout.revision,
    itemRevision: overview.sqlite.find(
      (table) => table.table === "thread_items",
    ).revision,
  };
}
