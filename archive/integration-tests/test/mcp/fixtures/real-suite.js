import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  realpath,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

export const options = {
  skip: Number(process.versions.node.split(".")[0]) < 24,
  timeout: 120000,
};
const runner = fileURLToPath(
  new URL("../../../../trajectory-mcp/test/live/runner.js", import.meta.url),
);

function rolloutMetadata(ids, index, secret) {
  const metadata = {
    id: ids[index],
    cwd: "/synthetic/complete-suite",
    ...(index === 0 ? { instructions: secret.repeat(2000) } : {}),
    ...(index
      ? {
          source: {
            sub_agent: {
              thread_spawn: {
                parent_thread_id: ids[0],
                agent_path: "synthetic-child",
              },
            },
          },
        }
      : {}),
  };
  return metadata;
}

function rolloutLines(metadata, secret) {
  const lines = [
    JSON.stringify({ type: "session_meta", payload: metadata }),
    JSON.stringify({
      type: "event_msg",
      payload: {
        user_message: {
          message: secret + "界😀".repeat(500),
          turn_id: "synthetic-turn",
          call_id: "synthetic-call",
        },
      },
    }),
    JSON.stringify({
      type: "event_msg",
      payload: {
        type: "agent_message",
        message: secret + "界😀".repeat(1000),
        turn_id: "synthetic-turn",
        call_id: "synthetic-call",
      },
    }),
    "{broken",
    "",
    ...Array.from({ length: 70 }, (_, ordinal) =>
      JSON.stringify({
        type: "event_msg",
        payload: { type: "user_message", message: `${secret}-${ordinal}` },
      }),
    ),
  ];
  return lines;
}

async function createRollouts(home, ids, secret) {
  for (let index = 0; index < ids.length; index++) {
    const lines = rolloutLines(rolloutMetadata(ids, index, secret), secret);
    if (index === 0)
      assert.ok(
        Buffer.byteLength(lines[0]) > 65536,
        "The root metadata must exercise oversized-line classification",
      );
    await writeFile(
      path.join(home, "sessions", `rollout-${ids[index]}.jsonl`),
      lines.join("\n") + "\n",
    );
  }
}

function createState(sqliteHome, ids, secret) {
  const state = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
  state.exec("CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT)");
  for (const id of ids)
    state
      .prepare("INSERT INTO threads VALUES(?,?,?)")
      .run(id, secret, "/synthetic/complete-suite");
  state.close();
}

function createHistory(sqliteHome, ids, secret) {
  const history = new DatabaseSync(
    path.join(sqliteHome, "thread_history_1.sqlite"),
  );
  const longColumn = "列".repeat(2000);
  history.exec(
    `CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT);CREATE TABLE thread_items(turn_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT,binary BLOB,"${longColumn}" TEXT);`,
  );
  for (let index = 0; index < ids.length; index++) {
    const turn = `synthetic-turn-${index}`;
    history
      .prepare("INSERT INTO thread_turns VALUES(?,?)")
      .run(ids[index], turn);
    for (let ordinal = 1; ordinal <= 4; ordinal++)
      history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?)").run(
        turn,
        ordinal,
        "userMessage",
        JSON.stringify({
          type: "userMessage",
          text: secret + "界😀".repeat(1000),
        }),
        Buffer.from(Array.from({ length: 7001 }, (_, offset) => offset % 256)),
        secret,
      );
  }
  history.close();
}

function createGoals(sqliteHome) {
  const goals = new DatabaseSync(path.join(sqliteHome, "goals_1.sqlite"));
  goals.exec("CREATE TABLE thread_goals(thread_id TEXT,content TEXT)");
  goals.close();
}

export async function fixture(t) {
  const temp = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "ctv-complete-suite-synthetic-")),
  );
  t.after(() => rm(temp, { recursive: true, force: true }));
  const home = path.join(temp, "source"),
    sqliteHome = path.join(temp, "sqlite");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(sqliteHome);
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
  ];
  const secret = "SYNTHETIC_PRIVATE_SOURCE_MUST_NOT_ESCAPE";
  await createRollouts(home, ids, secret);
  createState(sqliteHome, ids, secret);
  createHistory(sqliteHome, ids, secret);
  createGoals(sqliteHome);
  const result = {
    temp,
    home,
    sqliteHome,
    ids,
    secret,
    targets: path.join(temp, "targets.json"),
  };
  await writeTargets(result);
  return result;
}

export async function writeTargets(source, rootThread = source.ids[0]) {
  await writeFile(
    source.targets,
    JSON.stringify({
      root: { sessionId: source.ids[0], threadId: rootThread },
      subagents: [{ sessionId: source.ids[1], threadId: source.ids[1] }],
    }),
  );
}

export async function hashes(source) {
  const result = {};
  for (const directory of [
    path.join(source.home, "sessions"),
    source.sqliteHome,
  ]) {
    for (const filename of await readdir(directory)) {
      const file = path.join(directory, filename);
      result[file] = createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
    }
  }
  return result;
}

export function startRunner(t, source, args = []) {
  const child = spawn(
    process.execPath,
    [runner, "--allow-real-data", "--targets", source.targets, ...args],
    {
      env: {
        ...process.env,
        CI: "",
        CODEX_HOME: source.home,
        CODEX_SQLITE_HOME: source.sqliteHome,
        TMPDIR: source.temp,
        NODE_OPTIONS: "",
        CTV_MCP_REAL_RUN_BASE: "",
        CTV_MCP_MANAGE_SERVER: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGTERM");
  });
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const finished = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve({ code, stdout, stderr }));
  });
  return { child, finished };
}

export async function readReport(output) {
  const rows = output.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const summary = rows.at(-1);
  const serialized = await readFile(summary.reportFile, "utf8");
  return { rows, summary, serialized, report: JSON.parse(serialized) };
}

export async function waitForCapture(source, child) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (
      (await readdir(source.temp)).some((name) =>
        name.startsWith("ctv-mcp-frozen-"),
      )
    )
      return true;
    if (child.exitCode !== null) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}
