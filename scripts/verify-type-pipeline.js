import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { appendFile, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const sharedCompiler = path.join(root, "shared/node_modules/typescript/bin/tsc");
const clientCompiler = path.join(root, "trajectory-web/node_modules/typescript/bin/tsc");
const clientConfig = path.join(root, "trajectory-web/tsconfig.client.json");
const temp = await mkdtemp(path.join(await realpath(os.tmpdir()), "ctv-type-pipeline-"));
let watcher;
let runtimeWatcher;
let runtimeOutput = "";

function compile(args, compiler = clientCompiler) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [compiler, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    child.on("error", reject);
    child.on("exit", code => resolve({ code, output }));
  });
}

async function until(predicate, label) {
  const deadline = Date.now() + 15000;
  while (!(await predicate())) {
    if (watcher?.exitCode != null) throw new Error("Shared watcher exited early");
    if (runtimeWatcher?.exitCode != null) throw new Error("Node watcher exited early\n" + runtimeOutput);
    if (Date.now() > deadline) throw new Error("Timed out: " + label + "\n" + runtimeOutput);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

async function verifyWireContracts() {
  const home = path.join(temp, "synthetic-codex");
  const logRoot = path.join(temp, "synthetic-logs");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  await mkdir(path.join(logRoot, "2026-11-06"), { recursive: true });
  await writeFile(path.join(home, "sessions/contract.jsonl"), [
    { type: "session_meta", payload: { id: "synthetic-contract-thread", cwd: "/synthetic/project", timestamp: "2026-11-06T00:00:00Z" } },
    { type: "event_msg", payload: { type: "user_message", message: "synthetic contract body" } },
  ].map(record => JSON.stringify(record)).join("\n") + "\n");
  await writeFile(path.join(logRoot, "2026-11-06/server-" + "c".repeat(32) + "-1.jsonl"), '{"event":"synthetic.contract"}\n');
  const databases = [
    ["state_5.sqlite", "CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, cwd TEXT);", "INSERT INTO threads VALUES ('synthetic-contract-thread','Synthetic contract','/synthetic/project');"],
    ["thread_history_1.sqlite", "CREATE TABLE thread_turns (thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,summary TEXT);CREATE TABLE thread_items (thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT,content TEXT);", "INSERT INTO thread_turns VALUES ('synthetic-contract-thread','turn-1',1,'Synthetic turn');INSERT INTO thread_items VALUES ('synthetic-contract-thread','turn-1',1,'assistant_message','{\"type\":\"assistant_message\",\"text\":\"synthetic SQLite contract\"}','synthetic SQLite contract');"],
    ["goals_1.sqlite", "CREATE TABLE thread_goals (thread_id TEXT,goal_id TEXT,content TEXT);", "INSERT INTO thread_goals VALUES ('synthetic-contract-thread','goal-1','synthetic goal');"],
  ];
  for (const [name, schema, rows] of databases) {
    const database = new DatabaseSync(path.join(home, name));
    try { database.exec(schema); database.exec(rows); } finally { database.close(); }
  }
  const sources = [path.join(home, "sessions/contract.jsonl"), ...databases.map(([name]) => path.join(home, name)), path.join(logRoot, "2026-11-06/server-" + "c".repeat(32) + "-1.jsonl")];
  const sourceHashes = () => Promise.all(sources.map(async file => createHash("sha256").update(await readFile(file)).digest("hex")));
  const initialHashes = await sourceHashes();
  const { createAppServer } = await import(pathToFileURL(path.join(root, "trajectory-server/server-dist/index.js")));
  const { createLogServer } = await import(pathToFileURL(path.join(root, "log-server/server-dist/index.js")));
  const servers = [createAppServer({ home, sqliteHome: home, root: temp }), createLogServer({ logRoot })];
  try {
    for (const server of servers) await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const request = async (server, resource) => {
      const response = await fetch("http://127.0.0.1:" + server.address().port + resource, { signal: AbortSignal.timeout(3000) });
      assert.equal(response.status, 200);
      return response.json();
    };
    const sessions = await request(servers[0], "/api/sessions");
    assert.equal(sessions.length, 1);
    const base = "/api/sessions/" + sessions[0].id;
    const window = await request(servers[0], base + "?view=window");
    assert.ok(window.supplement.some(source => source.tables.some(table => table.rows.length > 0)), "Contract fixture must include real synthetic SQLite rows");
    const revision = encodeURIComponent(window.rollout.revision);
    const logList = await request(servers[1], "/api/logs");
    assert.equal(logList.files.length, 1);
    const samples = [
      ["SessionSummaryDto[]", sessions],
      ["SessionWindowDto", window],
      ["RolloutPageDto", await request(servers[0], base + "?view=page&line=1&revision=" + revision)],
      ["RolloutRawChunkDto", await request(servers[0], base + "?view=raw&line=1&revision=" + revision)],
      ["RolloutSearchDto", await request(servers[0], base + "?view=search&q=synthetic&revision=" + revision)],
      ["SessionHistoryDto", await request(servers[0], base + "?view=history")],
      ["HistorySearchDto", await request(servers[0], base + "?view=history-search&q=synthetic&afterIndex=0&supplementRevision=" + encodeURIComponent(window.supplementRevision))],
      ["SessionDetailDto", await request(servers[0], base)],
      ["LogList", logList],
      ["LogPage", await request(servers[1], "/api/logs/" + encodeURIComponent(logList.files[0].id))],
    ];
    const mainTypes = ["SessionSummaryDto", "SessionWindowDto", "RolloutPageDto", "RolloutRawChunkDto", "RolloutSearchDto", "SessionHistoryDto", "HistorySearchDto", "SessionDetailDto"];
    const fixture = `import type { ${mainTypes.join(", ")} } from ${JSON.stringify(path.join(root, "trajectory-web/src/types/api.ts"))};\nimport type { LogList, LogPage } from ${JSON.stringify(path.join(root, "log-web/src/types.ts"))};\n`
      + samples.map(([type, value], index) => `const sample${index} = ${JSON.stringify(value)} satisfies ${type};`).join("\n");
    await writeFile(path.join(temp, "contracts.ts"), fixture);
    await writeFile(path.join(temp, "tsconfig.contracts.json"), JSON.stringify({ extends: clientConfig, compilerOptions: { types: [] }, include: [path.join(temp, "contracts.ts")] }));
    const result = await compile(["-p", path.join(temp, "tsconfig.contracts.json")]);
    assert.equal(result.code, 0, "Synthetic HTTP responses no longer satisfy frontend DTOs:\n" + result.output);
    assert.deepEqual(await sourceHashes(), initialHashes, "Contract reads changed synthetic sources");
  } finally {
    for (const server of servers) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
}

try {
  await mkdir(path.join(temp, "shared"));
  for (const file of ["rollout-preview.ts", "tsconfig.json", "package.json"]) await cp(path.join(root, "shared", file), path.join(temp, "shared", file));
  await writeFile(path.join(temp, "package.json"), '{"type":"module"}');
  const sharedConfig = path.join(temp, "shared/tsconfig.json");
  const initial = await compile(["-p", sharedConfig], sharedCompiler);
  assert.equal(initial.code, 0, initial.output);
  const outputPath = path.join(temp, "shared/dist/rollout-preview.js");
  assert.match(await readFile(outputPath, "utf8"), /export function previewFromRecord/);
  assert.match(await readFile(path.join(temp, "shared/dist/rollout-preview.d.ts"), "utf8"), /unknown/);
  watcher = spawn(process.execPath, [sharedCompiler, "-p", sharedConfig, "--watch", "--preserveWatchOutput"], { stdio: ["ignore", "pipe", "pipe"] });
  let watchOutput = "";
  watcher.stdout.on("data", chunk => { watchOutput += chunk; });
  watcher.stderr.on("data", chunk => { watchOutput += chunk; });
  await until(() => watchOutput.includes("Watching for file changes"), "initial shared watch compilation");
  const watchServer = path.join(temp, "trajectory-server");
  await mkdir(path.join(watchServer, "node_modules/@codex-trajectory"), { recursive: true });
  await cp(path.join(root, "trajectory-server/server-dist"), path.join(watchServer, "server-dist"), { recursive: true });
  await cp(path.join(root, "trajectory-server/package.json"), path.join(watchServer, "package.json"));
  await symlink(path.join(temp, "shared"), path.join(watchServer, "node_modules/@codex-trajectory/rollout-preview"), "junction");
  assert.match(await readFile(path.join(watchServer, "server-dist/session-discovery.js"), "utf8"), /from ["']@codex-trajectory\/rollout-preview["']/);
  const watchHome = path.join(temp, "watch-synthetic-codex");
  await mkdir(path.join(watchHome, "sessions"), { recursive: true });
  const watchEntry = path.join(watchServer, "watch-entry.mjs");
  await writeFile(watchEntry, `import { createAppServer } from './server-dist/index.js';
    console.log('synthetic-shared-import:' + import.meta.resolve('@codex-trajectory/rollout-preview'));
    const home = ${JSON.stringify(watchHome)};
    const server = createAppServer({home, sqliteHome: home, root: ${JSON.stringify(temp)}});
    server.listen(0, '127.0.0.1', () => console.log('synthetic-server-ready:' + server.address().port));`);
  runtimeWatcher = spawn(process.execPath, ["--watch", watchEntry], { detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_OPTIONS: "", CODEX_HOME: watchHome, CODEX_SQLITE_HOME: watchHome, CTV_LOG_ROOT: path.join(temp, "watch-owned-logs") } });
  runtimeWatcher.stdout.on("data", chunk => { runtimeOutput += chunk; });
  runtimeWatcher.stderr.on("data", chunk => { runtimeOutput += chunk; });
  await until(() => runtimeOutput.includes("synthetic-server-ready:"), "compiled Node watch initial startup");
  assert.match(runtimeOutput, /synthetic-shared-import:.*\/shared\/dist\/rollout-preview\.js/);
  await appendFile(path.join(temp, "shared/rollout-preview.ts"), '\nexport const WATCH_PROBE = "synthetic-watch-update";\n');
  await until(async () => (await readFile(outputPath, "utf8")).includes("synthetic-watch-update"), "shared watch output update");
  await until(() => (runtimeOutput.match(/synthetic-server-ready:/g) ?? []).length >= 2, "Node watch restart after shared dependency update");
  await verifyWireContracts();
  const cacheImports = `import {createRolloutPageCache} from ${JSON.stringify(path.join(root, "trajectory-web/src/lib/rollout-page-cache.ts"))};
    import type {PagedRolloutEntry} from ${JSON.stringify(path.join(root, "trajectory-web/src/types/timeline.ts"))};
    const cache = createRolloutPageCache<PagedRolloutEntry[]>();
    const page = cache.get('synthetic', 1)!;
    const entry = page[0]!;\n`;
  const cachePositive = cacheImports + `const title: string = entry.title;
    const text: string | undefined = entry.contentParts?.[0]?.text;
    const changed = {...entry, title:'copy', originalLocator:{...entry.originalLocator, revision:'copy'}} satisfies PagedRolloutEntry;
    const drafts: PagedRolloutEntry[] = [];
    drafts.push(changed);
    cache.set('synthetic', 1, drafts);`;
  const cacheNegative = cacheImports + `entry.title = 'mutation';
    entry.originalLocator.revision = 'mutation';
    if (entry.contentParts?.[0]) entry.contentParts[0].text = 'mutation';`;
  for (const [label, source] of [["positive", cachePositive], ["negative", cacheNegative]]) {
    const name = "cache-" + label;
    await writeFile(path.join(temp, name + ".ts"), source);
    await writeFile(path.join(temp, name + ".json"), JSON.stringify({ extends: clientConfig, compilerOptions: { types: [] }, include: [path.join(temp, name + ".ts")] }));
    const result = await compile(["-p", path.join(temp, name + ".json")]);
    if (label === "positive") assert.equal(result.code, 0, result.output);
    else {
      assert.notEqual(result.code, 0);
      for (const field of ["title", "revision", "text"]) assert.ok(result.output.includes(`Cannot assign to '${field}' because it is a read-only property`), result.output);
    }
  }
  await writeFile(path.join(temp, "invalid.ts"), 'const sentinel: string = 42;\nexport { sentinel };\n');
  // The temporary fixture needs no ambient packages; retain the real strict/noEmit settings.
  await writeFile(path.join(temp, "tsconfig.invalid.json"), JSON.stringify({ extends: clientConfig, compilerOptions: { types: [] }, include: [path.join(temp, "invalid.ts")] }));
  const negative = await compile(["-p", path.join(temp, "tsconfig.invalid.json")]);
  assert.notEqual(negative.code, 0, "Client type errors must fail the command");
  assert.match(negative.output, /Type 'number' is not assignable to type 'string'/);
  console.log("Type pipeline passed: clean shared JS/declarations, shared watch and Node restart, synthetic HTTP/SQLite/DTO contracts and source hashes, readonly cache views, client type errors return non-zero");
} finally {
  if (runtimeWatcher && runtimeWatcher.exitCode == null) {
    const stopped = new Promise(resolve => runtimeWatcher.once("exit", resolve));
    if (process.platform === "win32") runtimeWatcher.kill("SIGTERM");
    else process.kill(-runtimeWatcher.pid, "SIGTERM");
    await stopped;
  }
  if (watcher && watcher.exitCode == null) {
    const stopped = new Promise(resolve => watcher.once("exit", resolve));
    watcher.kill("SIGTERM");
    await stopped;
  }
  await rm(temp, { recursive: true, force: true });
}
