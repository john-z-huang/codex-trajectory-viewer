import { throwIfAborted } from "./workspace.js";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { treeEvidenceRecords } from "./tree-evidence-fixtures.js";
import { subagentHistoryRows } from "./subagent-fixtures.js";
import { treeSessionFixtures, treeHistoryRows } from "./tree-fixtures.js";

export const TARGET_SESSION_TITLE = "CLI smoke detail target";
export const JSONL_BODY =
  "Synthetic JSONL body rendered in the browser CLI smoke.";
export const SQLITE_BODY =
  "Synthetic SQLite history row for the browser CLI smoke.";
export const LOG_BODY = "SYNTHETIC_LOG_BROWSER_SENTINEL";

export async function createSyntheticFixtures(tempRoot) {
  const home = path.join(tempRoot, "codex-home");
  const sqliteHome = path.join(tempRoot, "sqlite-home");
  const sessionsDirectory = path.join(home, "sessions", "2026", "11", "02");
  await mkdir(sessionsDirectory, { recursive: true });
  await mkdir(sqliteHome, { recursive: true });

  const sessions = createSessionFixtures();
  const sourceFiles = await writeSessionRollouts(sessionsDirectory, sessions);
  await createStateDatabase(sqliteHome, sessions);
  await createHistoryDatabase(sqliteHome, findDetailSession(sessions));
  await createGoalsDatabase(sqliteHome);
  sourceFiles.push(...databaseFiles(sqliteHome));
  return { home, sqliteHome, sessions, sourceFiles };
}

function createSessionFixtures() {
  const parentId = randomUUID();
  const targetId = randomUUID();
  return [
    {
      id: parentId,
      title: "CLI smoke primary row",
      rolloutCwd: "/synthetic/browser-cli/old-primary",
      cwd: "/synthetic/browser-cli/primary",
      timestamp: "2026-11-02T11:00:00.000Z",
      message: "Synthetic primary rollout row.",
    },
    {
      id: targetId,
      title: TARGET_SESSION_TITLE,
      cwd: "/synthetic/browser-cli/detail-target",
      timestamp: "2026-11-02T10:55:00.000Z",
      message: JSONL_BODY,
    },
    {
      id: randomUUID(),
      title: "CLI smoke child",
      cwd: "/synthetic/browser-cli/child-workspace",
      timestamp: "2026-11-02T10:59:00.000Z",
      message: "Synthetic child rollout row.",
      source: {
        subagent: {
          thread_spawn: {
            parent_thread_id: parentId,
            agent_path: "/root/cli-worker",
          },
        },
      },
    },
    {
      id: randomUUID(),
      title: "CLI smoke Guardian review",
      cwd: "/synthetic/browser-cli/old-primary",
      timestamp: "2026-11-02T10:58:00.000Z",
      message: "Synthetic Guardian review.",
      parentThreadId: parentId,
      source: { subagent: { other: "guardian" } },
    },
    ...treeSessionFixtures(targetId),
    {
      id: randomUUID(),
      title: "CLI smoke standalone row",
      cwd: "/synthetic/browser-cli/standalone",
      timestamp: "2026-11-02T10:54:00.000Z",
      message: "Synthetic standalone root task.",
    },
  ];
}

async function writeSessionRollouts(directory, sessions) {
  const files = [];
  for (const session of sessions) {
    const timestampPart = session.timestamp.slice(0, 19).replace(/:/g, "-");
    const filename = "rollout-" + timestampPart + "-" + session.id + ".jsonl";
    const records = sessionRolloutRecords(session);
    const file = path.join(directory, filename);
    await writeFile(
      file,
      records.map((record) => JSON.stringify(record)).join("\n") + "\n",
      "utf8",
    );
    files.push(file);
  }
  return files;
}

function sessionRolloutRecords(session) {
  return [
    {
      timestamp: session.timestamp,
      type: "session_meta",
      payload: {
        id: session.id,
        base_instructions: {
          text: "合成基础指令正文\n\n合成基础指令末尾",
          provenance: { model: "synthetic-base-provenance" },
        },
        ...(session.source ? { source: session.source } : {}),
        ...(session.parentThreadId
          ? {
              parent_thread_id: session.parentThreadId,
              thread_source: "guardian_review",
            }
          : {}),
        name: session.title,
        title: session.title,
        cwd: session.rolloutCwd ?? session.cwd,
        initial_user_message: session.message,
      },
    },
    {
      timestamp: session.timestamp,
      type: "event_msg",
      payload: {
        type: "user_message",
        message: session.message,
        ...(session.title === TARGET_SESSION_TITLE
          ? { turn_id: "synthetic-turn-1" }
          : {}),
      },
    },
    ...treeEvidenceRecords(session),
    ...(session.treeRecords ?? []),
  ];
}

async function createStateDatabase(sqliteHome, sessions) {
  const rows = sessions.map((session) => ({
    sql: "INSERT INTO threads (id, title, name, cwd, model, tokens_used, source, archived, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    values: [
      session.id,
      session.title,
      session.title,
      session.cwd,
      "browser-smoke",
      12,
      session.source ? JSON.stringify(session.source) : "synthetic",
      0,
      Date.parse(session.timestamp),
    ],
  }));
  await createDatabase(
    path.join(sqliteHome, "state_5.sqlite"),
    "CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, name TEXT, cwd TEXT, model TEXT, tokens_used INTEGER, source TEXT, archived INTEGER, updated_at_ms INTEGER);",
    rows,
  );
}

async function createHistoryDatabase(sqliteHome, session) {
  await createDatabase(
    path.join(sqliteHome, "thread_history_1.sqlite"),
    "CREATE TABLE thread_turns (thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, summary TEXT, first_user_item_id TEXT, final_agent_item_id TEXT, started_at TEXT, completed_at TEXT);" +
      "CREATE TABLE thread_items (thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, item_type TEXT, item_json TEXT, content TEXT, item_id TEXT);",
    [
      {
        sql: "INSERT INTO thread_turns (thread_id, turn_id, rollout_ordinal, summary, first_user_item_id, final_agent_item_id, started_at, completed_at) VALUES (?, ?, ?, ?, 'user-1', 'agent-1','2026-11-02T10:55:00.000Z','2026-11-02T10:55:52.000Z')",
        values: [
          session.id,
          "synthetic-turn-1",
          1,
          "Synthetic browser smoke turn",
        ],
      },
      {
        sql: "INSERT INTO thread_items (thread_id, turn_id, rollout_ordinal, item_type, item_json, content, item_id) VALUES (?, ?, ?, ?, ?, ?, 'agent-1')",
        values: [
          session.id,
          "synthetic-turn-1",
          1,
          "assistant_message",
          JSON.stringify({
            type: "agentMessage",
            text:
              "最终消息正文\n\n" +
              "长回复段落。\n\n".repeat(100) +
              "最终消息末尾",
          }),
          SQLITE_BODY,
        ],
      },
      {
        sql: "INSERT INTO thread_items (thread_id, turn_id, rollout_ordinal, item_id, item_json) VALUES (?, 'synthetic-turn-1', 0, 'user-1', ?)",
        values: [
          session.id,
          JSON.stringify({
            type: "userMessage",
            content: [{ type: "text", text: "首条消息正文" }],
          }),
        ],
      },
      ...subagentHistoryRows(session.id),
      ...treeHistoryRows(session.id),
    ],
  );
}

function findDetailSession(sessions) {
  const session = sessions.find((item) => item.title === TARGET_SESSION_TITLE);
  if (!session) throw new Error("Synthetic detail session fixture is missing");
  return session;
}

async function createGoalsDatabase(sqliteHome) {
  await createDatabase(
    path.join(sqliteHome, "goals_1.sqlite"),
    "CREATE TABLE thread_goals (thread_id TEXT, goal_id TEXT, content TEXT);",
  );
}

async function createDatabase(filePath, schema, rows = []) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const database = new DatabaseSync(filePath);
  try {
    database.exec(schema);
    for (const row of rows) database.prepare(row.sql).run(...row.values);
  } finally {
    database.close();
  }
}

function databaseFiles(sqliteHome) {
  return ["state_5.sqlite", "thread_history_1.sqlite", "goals_1.sqlite"].map(
    (name) => path.join(sqliteHome, name),
  );
}

export async function createSyntheticLogFixture(tempRoot, signal) {
  const logRoot = path.join(tempRoot, "synthetic-logs");
  const dateDirectory = path.join(logRoot, "2026-11-06");
  await mkdir(dateDirectory, { recursive: true });
  throwIfAborted(signal);
  const file = path.join(
    dateDirectory,
    "server-" + "b".repeat(32) + "-1.jsonl",
  );
  const rows = [
    JSON.stringify({
      time: "2026-11-06T00:00:00.000Z",
      level: "info",
      source: "server",
      event: "synthetic.log.ready",
      message: LOG_BODY,
      operation_id: "synthetic-operation",
      request_id: "synthetic-request",
    }),
    "{malformed synthetic log row",
    JSON.stringify({ unknown_event: "synthetic unknown log" }),
  ];
  await writeFile(file, rows.join("\n") + "\n");
  return { logRoot, sourceFiles: [file] };
}

export async function sourceHashes(files) {
  const hashes = [];
  for (const file of files) {
    hashes.push(
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
    );
  }
  return hashes;
}
