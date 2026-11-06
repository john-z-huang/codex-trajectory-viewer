import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { compile } from "./compiler.js";

const REQUEST_TIMEOUT_MS = 3000;

export async function verifyWireContracts(context) {
  const { root, tempRoot } = context;
  const fixture = await createWireFixture(tempRoot);
  const originalHashes = await hashFiles(fixture.sourceFiles);
  const servers = await createContractServers(root, tempRoot, fixture);
  let failure;

  try {
    await startServers(servers);
    const samples = await readHttpSamples(servers);
    await compileHttpSamples(context, samples);
  } catch (error) {
    failure = error;
  }

  try {
    await closeServers(servers);
    assert.deepEqual(
      await hashFiles(fixture.sourceFiles),
      originalHashes,
      "Synthetic HTTP reads changed their JSONL, SQLite, or log sources",
    );
  } catch (cleanupError) {
    failure = combineFailures(failure, cleanupError);
  }
  if (failure) throw failure;
}

async function createWireFixture(tempRoot) {
  const home = path.join(tempRoot, "synthetic-codex");
  const logRoot = path.join(tempRoot, "synthetic-logs");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(path.join(logRoot, "2026-11-06"), { recursive: true });

  const rollout = path.join(home, "sessions/contract.jsonl");
  const log = path.join(
    logRoot,
    "2026-11-06/server-" + "c".repeat(32) + "-1.jsonl",
  );
  await writeFile(rollout, contractRollout());
  await writeFile(log, '{"event":"synthetic.contract"}\n');
  const databases = await createDatabases(home);

  return { home, logRoot, sourceFiles: [rollout, ...databases, log] };
}

function contractRollout() {
  const records = [
    {
      type: "session_meta",
      payload: {
        id: "synthetic-contract-thread",
        cwd: "/synthetic/project",
        timestamp: "2026-11-06T00:00:00Z",
      },
    },
    {
      type: "event_msg",
      payload: { type: "user_message", message: "synthetic contract body" },
    },
  ];
  return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
}

async function createDatabases(home) {
  const files = [
    createStateDatabase(home),
    createHistoryDatabase(home),
    createGoalsDatabase(home),
  ];
  return Promise.all(files);
}

async function createStateDatabase(home) {
  const file = path.join(home, "state_5.sqlite");
  await executeFixtureSql(file, [
    "CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, cwd TEXT)",
    "INSERT INTO threads VALUES ('synthetic-contract-thread','Synthetic contract','/synthetic/project')",
  ]);
  return file;
}

async function createHistoryDatabase(home) {
  const file = path.join(home, "thread_history_1.sqlite");
  await executeFixtureSql(file, [
    "CREATE TABLE thread_turns (thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,summary TEXT)",
    "CREATE TABLE thread_items (thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT,content TEXT)",
    "INSERT INTO thread_turns VALUES ('synthetic-contract-thread','turn-1',1,'Synthetic turn')",
    "INSERT INTO thread_items VALUES ('synthetic-contract-thread','turn-1',1,'assistant_message','{\"type\":\"assistant_message\",\"text\":\"synthetic SQLite contract\"}','synthetic SQLite contract')",
  ]);
  return file;
}

async function createGoalsDatabase(home) {
  const file = path.join(home, "goals_1.sqlite");
  await executeFixtureSql(file, [
    "CREATE TABLE thread_goals (thread_id TEXT,goal_id TEXT,content TEXT)",
    "INSERT INTO thread_goals VALUES ('synthetic-contract-thread','goal-1','synthetic goal')",
  ]);
  return file;
}

async function executeFixtureSql(file, statements) {
  const database = new DatabaseSync(file);
  try {
    for (const statement of statements) database.exec(statement);
  } finally {
    database.close();
  }
}

async function createContractServers(root, tempRoot, fixture) {
  const { createAppServer } = await import(
    pathToFileURL(path.join(root, "trajectory-server/server-dist/index.js"))
  );
  const { createLogServer } = await import(
    pathToFileURL(path.join(root, "log-server/server-dist/index.js"))
  );
  return [
    createAppServer({
      home: fixture.home,
      sqliteHome: fixture.home,
      root: tempRoot,
    }),
    createLogServer({ logRoot: fixture.logRoot }),
  ];
}

async function startServers(servers) {
  for (const server of servers) {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
  }
}

async function readHttpSamples(servers) {
  const [sessionServer, logServer] = servers;
  return [
    ...(await readSessionSamples(sessionServer)),
    ...(await readLogSamples(logServer)),
  ];
}

async function readSessionSamples(sessionServer) {
  const sessions = await requestJson(sessionServer, "/api/sessions");
  assert.equal(sessions.length, 1);
  const sessionPath = "/api/sessions/" + sessions[0].id;
  const window = await requestJson(sessionServer, sessionPath + "?view=window");
  assertHasSyntheticSqliteRows(window);
  const revision = encodeURIComponent(window.rollout.revision);

  return [
    ["SessionSummaryDto[]", sessions],
    ["SessionWindowDto", window],
    [
      "RolloutPageDto",
      await requestJson(
        sessionServer,
        sessionPath + "?view=page&line=1&revision=" + revision,
      ),
    ],
    [
      "RolloutRawChunkDto",
      await requestJson(
        sessionServer,
        sessionPath + "?view=raw&line=1&revision=" + revision,
      ),
    ],
    [
      "RolloutSearchDto",
      await requestJson(
        sessionServer,
        sessionPath + "?view=search&q=synthetic&revision=" + revision,
      ),
    ],
    [
      "SessionHistoryDto",
      await requestJson(sessionServer, sessionPath + "?view=history"),
    ],
    [
      "HistorySearchDto",
      await requestJson(
        sessionServer,
        sessionPath +
          "?view=history-search&q=synthetic&afterIndex=0&supplementRevision=" +
          encodeURIComponent(window.supplementRevision),
      ),
    ],
    ["SessionDetailDto", await requestJson(sessionServer, sessionPath)],
  ];
}

async function readLogSamples(logServer) {
  const logList = await requestJson(logServer, "/api/logs");
  return [
    ["LogList", logList],
    [
      "LogPage",
      await requestJson(
        logServer,
        "/api/logs/" + encodeURIComponent(logList.files[0].id),
      ),
    ],
  ];
}

async function requestJson(server, route) {
  const address = server.address();
  const response = await fetch("http://127.0.0.1:" + address.port + route, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert.equal(response.status, 200, route + " must return HTTP 200");
  return response.json();
}

function assertHasSyntheticSqliteRows(window) {
  const hasRows = window.supplement.some((source) =>
    source.tables.some((table) => table.rows.length > 0),
  );
  assert.ok(hasRows, "Contract fixture must include synthetic SQLite rows");
}

async function compileHttpSamples(context, samples) {
  const { root, tempRoot, clientConfig, compiler } = context;
  const file = path.join(tempRoot, "contracts.ts");
  await writeFile(file, contractSource(root, samples));
  const config = path.join(tempRoot, "tsconfig.contracts.json");
  await writeFile(
    config,
    JSON.stringify({
      extends: clientConfig,
      compilerOptions: { types: [] },
      include: [file],
    }),
  );
  const result = await compile({ args: ["-p", config], compiler });
  assert.equal(
    result.code,
    0,
    "Synthetic HTTP responses no longer satisfy frontend DTOs:\n" +
      result.output,
  );
}

function contractSource(root, samples) {
  const clientTypes = [
    "SessionSummaryDto",
    "SessionWindowDto",
    "RolloutPageDto",
    "RolloutRawChunkDto",
    "RolloutSearchDto",
    "SessionHistoryDto",
    "HistorySearchDto",
    "SessionDetailDto",
  ];
  const imports = [
    `import type { ${clientTypes.join(", ")} } from ${JSON.stringify(path.join(root, "trajectory-web/src/types/api.ts"))};`,
    `import type { LogList, LogPage } from ${JSON.stringify(path.join(root, "log-web/src/types.ts"))};`,
  ];
  const declarations = samples.map(
    ([type, value], index) =>
      `const sample${index} = ${JSON.stringify(value)} satisfies ${type};`,
  );
  return [...imports, ...declarations].join("\n");
}

async function closeServers(servers) {
  let failure;
  for (const server of servers) {
    try {
      await closeServer(server);
    } catch (error) {
      failure = combineFailures(failure, error);
    }
  }
  if (failure) throw failure;
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

async function hashFiles(files) {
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

function combineFailures(primary, cleanup) {
  if (!primary) return cleanup;
  return new Error(
    (primary.message ?? String(primary)) +
      "; contract cleanup failed: " +
      (cleanup.message ?? String(cleanup)),
    { cause: primary },
  );
}
