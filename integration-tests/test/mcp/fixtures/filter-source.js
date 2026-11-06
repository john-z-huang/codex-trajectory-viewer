import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { connectSource } from "./stdio-source.js";

async function createRollout(home) {
  const records = [
    JSON.stringify({
      type: "session_meta",
      payload: { id: "filter-synthetic", cwd: "/synthetic/filters" },
    }),
  ];
  const tokenCount = JSON.stringify({
    type: "event_msg",
    payload: { type: "token_count", message: "needle" },
  });
  records.push(...Array(300).fill(tokenCount));
  const userLine = records.push(
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "needle user" }],
      },
    }),
  );
  const assistantLine = records.push(
    JSON.stringify({
      type: "event_msg",
      payload: { type: "agent_message", message: "needle assistant" },
    }),
  );
  const toolLine = records.push(
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "function_call",
        name: "synthetic",
        arguments: "needle",
      },
    }),
  );
  records.push(
    "{broken",
    "",
    JSON.stringify({ type: "unknown", payload: "needle" }),
  );
  await writeFile(
    path.join(home, "sessions/synthetic.jsonl"),
    records.join("\n"),
  );
  return { userLine, assistantLine, toolLine };
}

function createHistory(sqliteHome) {
  const history = new DatabaseSync(
    path.join(sqliteHome, "thread_history_1.sqlite"),
  );
  history.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE thread_items(thread_id TEXT, rollout_ordinal INTEGER, item_type TEXT, item_json TEXT, content TEXT)",
  );
  const insert = history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
  for (let i = 1; i <= 520; i++)
    insert.run(
      "filter-synthetic",
      i,
      "reasoning",
      '{"type":"reasoning"}',
      "needle reasoning",
    );
  const longContent = "needle 😀 message ".repeat(2000);
  insert.run(
    "filter-synthetic",
    521,
    "reasoning",
    '{"type":"userMessage"}',
    longContent,
  );
  insert.run(
    "filter-synthetic",
    522,
    "agentMessage",
    "{broken",
    "needle assistant",
  );
  insert.run(
    "filter-synthetic",
    523,
    "reasoning",
    '{"type":"reasoning","type":"mcpToolCall"}',
    "needle tool",
  );
  insert.run(
    "filter-synthetic",
    524,
    "userMessage",
    '{"type":"future-type"}',
    "needle unknown",
  );
  return history;
}

function createState(sqliteHome) {
  const state = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
  state.exec(
    "CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT); INSERT INTO threads VALUES('filter-synthetic','Filter synthetic','/synthetic/filters')",
  );
  state.close();
}

export async function fixture(t) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "ctv-mcp-filters-"));
  const home = path.join(temp, "codex"),
    sqliteHome = path.join(temp, "sqlite");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(sqliteHome);
  const lines = await createRollout(home);
  const history = createHistory(sqliteHome);
  createState(sqliteHome);
  const cleanup = () => {
    history.close();
    return rm(temp, { recursive: true, force: true });
  };
  const connection = await connectSource(t, { home, sqliteHome, cleanup });
  const overview = await connection.call("get_session", {
    sessionId: "filter-synthetic",
  });
  const tableRevision = overview.sqlite.find(
    (source) => source.table === "thread_items",
  ).revision;
  return {
    ...connection,
    get stderr() {
      return connection.stderr;
    },
    ...lines,
    overview,
    sessionRef: overview.session.sessionRef,
    revision: overview.rollout.revision,
    tableRevision,
  };
}
