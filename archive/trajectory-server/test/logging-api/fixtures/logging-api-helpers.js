import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import {
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { createAppServer } from "../../../server-dist/index.js";
import { createAppLogger } from "../../../server-dist/logger.js";

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SERVER_HTTP_EVENTS = new Set([
  "http_request_terminal",
  "http_request_failed",
  "http_request_aborted",
]);

export const LOGGER_INSTANCE_ID = "fedcba9876543210fedcba9876543210";

/**
 * 创建合成源和临时输出的独立沙箱。
 */
export async function makeSandbox(t, { separateSqliteHome = false } = {}) {
  const tempRoot = await realpath(os.tmpdir());
  const base = await mkdtemp(path.join(tempRoot, "ctv-logging-api-test-"));
  const home = path.join(base, "codex-home");
  const sqliteHome = separateSqliteHome ? path.join(base, "sqlite-home") : home;
  await mkdir(home, { recursive: true });
  if (sqliteHome !== home) await mkdir(sqliteHome, { recursive: true });
  const environment = {
    base,
    home,
    sqliteHome,
    server: null,
    logger: null,
    databaseWriters: [],
  };
  t.after(async () => {
    if (environment.server?.listening)
      await new Promise((resolve) => environment.server.close(() => resolve()));
    for (const database of environment.databaseWriters) {
      try {
        database.close();
      } catch {
        /* test cleanup */
      }
    }
    if (environment.logger) await environment.logger.close();
    await rm(base, { recursive: true, force: true });
  });
  return environment;
}

/**
 * 构造可检查安全事件的测试日志接收器。
 */
export function captureLogger({
  minLevel = "debug",
  clock = () => new Date(2026, 9, 30, 12),
} = {}) {
  const records = [];
  const serialized = [];
  const logger = createAppLogger({
    sink: {
      /**
       * 接收本场景的写入记录以验证队列或失败行为。
       */
      async write(record, line) {
        records.push(record);
        serialized.push(line);
      },
      /**
       * 执行测试接收器的关闭动作以验证资源回收。
       */
      async close() {},
    },
    instanceId: LOGGER_INSTANCE_ID,
    minLevel,
    clock,
    /**
     * 提供本场景的诊断流替身，隔离真实 stderr 输出。
     */
    stderr: () => undefined,
  });
  return { logger, records, serialized };
}

/**
 * 在随机回环端口启动用例服务并注册关闭。
 */
export async function startServer(environment, logger) {
  environment.logger = logger ?? null;
  const server = createAppServer({
    home: environment.home,
    sqliteHome: environment.sqliteHome,
    logger,
  });
  environment.server = server;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

/**
 * 构造符合上报协议的合成浏览器事件。
 */
export function browserEvent({
  clientId = randomUUID(),
  eventId = randomUUID(),
  sequence = 1,
} = {}) {
  return {
    event: "browser_tab",
    action: "open",
    tab_id: randomUUID(),
    operation_id: randomUUID(),
    client_id: clientId,
    event_id: eventId,
    client_time: "2026-10-30T12:00:00.000Z",
    client_seq: sequence,
  };
}

/**
 * 以原始 HTTP 请求覆盖媒体与流边界。
 */
export function rawRequest(
  base,
  { method = "GET", pathname = "/", headers = {}, body, chunks } = {},
) {
  const address = new URL(base);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: address.hostname,
        port: address.port,
        path: pathname,
        method,
        headers: { host: address.host, ...headers },
      },
      (response) => {
        const parts = [];
        response.on("data", (part) => parts.push(part));
        response.on("end", () => {
          const text = Buffer.concat(parts).toString("utf8");
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          resolve({
            status: response.statusCode,
            headers: response.headers,
            text,
            json,
          });
        });
      },
    );
    request.once("error", reject);
    if (chunks) {
      for (const chunk of chunks) request.write(chunk);
      request.end();
    } else if (body !== undefined) request.end(body);
    else request.end();
  });
}

/**
 * 向隔离日志入口提交合成事件批次。
 */
export async function postEvents(
  base,
  events,
  { origin = base, host, contentType = "application/json" } = {},
) {
  const headers = { origin, "content-type": contentType };
  if (host !== undefined) headers.host = host;
  return rawRequest(base, {
    method: "POST",
    pathname: "/api/logs",
    headers,
    body: JSON.stringify({ events }),
  });
}

/**
 * 等待可观察条件满足，超时使本用例失败。
 */
export async function waitFor(predicate, message) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * 计算单个合成源文件的内容摘要。
 */
export async function fileHash(file) {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

/**
 * 检查用例临时路径，不访问真实用户目录。
 */
export async function pathExists(file) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * 计算合成来源文件摘要，供读取前后对比。
 */
export async function hashes(files) {
  const entries = await Promise.all(
    files.map(async (file) => [file, await fileHash(file)]),
  );
  return Object.fromEntries(entries);
}

/**
 * 创建本用例的隔离 SQLite fixture。
 */
export function createDatabase(file, setup) {
  const database = new DatabaseSync(file);
  try {
    setup(database);
  } finally {
    database.close();
  }
}

/**
 * 发送带合成关联信息的读取请求。
 */
export async function correlatedGet(
  base,
  records,
  pathname,
  operationId,
  extraHeaders = {},
) {
  const response = await fetch(`${base}${pathname}`, {
    headers: { "X-Operation-Id": operationId, ...extraHeaders },
  });
  const requestId = response.headers.get("x-request-id");
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  assert.match(
    requestId ?? "",
    UUID_RE,
    "server response must provide a fresh request ID",
  );
  await waitFor(
    () =>
      records.some(
        (record) =>
          SERVER_HTTP_EVENTS.has(record.event) &&
          record.request_id === requestId,
      ),
    "HTTP request did not produce a terminal event",
  );
  const terminal = records.filter(
    (record) =>
      SERVER_HTTP_EVENTS.has(record.event) && record.request_id === requestId,
  );
  assert.equal(
    terminal.length,
    1,
    "a request must produce exactly one terminal HTTP record",
  );
  return { response, requestId, body, text, terminal: terminal[0] };
}

/**
 * 核对安全诊断中的请求关联而不暴露正文。
 */
export function assertCorrelation(
  result,
  { operationId, route, status, hasOperationId = true },
) {
  assert.equal(result.response.status, status);
  assert.equal(result.terminal.route, route);
  assert.equal(result.terminal.status, status);
  assert.equal(result.terminal.request_id, result.requestId);
  if (hasOperationId) assert.equal(result.terminal.operation_id, operationId);
  else assert.equal(Object.hasOwn(result.terminal, "operation_id"), false);
}

/**
 * 生成仅供当前用例使用的合成会话。
 */
export async function createSessionFixture(
  home,
  { id, title, cwd, message, largeMessage } = {},
) {
  const sessionRoot = path.join(home, "sessions", "2026", "10", "30");
  await mkdir(sessionRoot, { recursive: true });
  const rolloutPath = path.join(sessionRoot, "synthetic.jsonl");
  const records = [
    {
      timestamp: "2026-10-30T12:00:00.000Z",
      type: "session_meta",
      payload: { id, cwd, initial_user_message: title },
    },
    {
      timestamp: "2026-10-30T12:00:01.000Z",
      type: "event_msg",
      payload: { type: "user_message", message },
    },
  ];
  if (largeMessage)
    records.push({
      timestamp: "2026-10-30T12:00:02.000Z",
      type: "event_msg",
      payload: { type: "agent_message", message: largeMessage },
    });
  await writeFile(
    rolloutPath,
    `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
  );
  return rolloutPath;
}

/**
 * 为允许三库建立可关联的合成数据。
 */
export async function createHealthySqliteFixtures(
  home,
  sessionId,
  { query } = {},
) {
  const statePath = path.join(home, "state_5.sqlite");
  createDatabase(statePath, (db) => {
    db.exec(
      "CREATE TABLE threads(id TEXT, name TEXT, title TEXT, cwd TEXT, model TEXT);",
    );
    db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?)").run(
      sessionId,
      "API synthetic title",
      "API synthetic title",
      "/synthetic/api-project",
      "fixture-model",
    );
  });

  const historyPath = path.join(home, "thread_history_1.sqlite");
  createDatabase(historyPath, (db) => {
    db.exec(
      "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, summary TEXT);",
    );
    db.exec(
      "CREATE TABLE thread_items(thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, item_json TEXT, content TEXT);",
    );
    db.prepare("INSERT INTO thread_turns VALUES (?, ?, ?, ?)").run(
      sessionId,
      "synthetic-turn-1",
      1,
      "synthetic summary",
    );
    db.prepare("INSERT INTO thread_items VALUES (?, ?, ?, ?, ?)").run(
      sessionId,
      "synthetic-turn-1",
      1,
      JSON.stringify({ type: "agentMessage", text: query }),
      query,
    );
  });

  const goalsPath = path.join(home, "goals_1.sqlite");
  createDatabase(goalsPath, (db) =>
    db.exec(
      "CREATE TABLE thread_goals(thread_id TEXT, goal_id TEXT, content TEXT);",
    ),
  );
  return [statePath, historyPath, goalsPath];
}
