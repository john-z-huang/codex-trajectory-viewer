import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import {
  makeSandbox,
  captureLogger,
  startServer,
  browserEvent,
  postEvents,
  waitFor,
  fileHash,
  pathExists,
  hashes,
  createDatabase,
  correlatedGet,
  assertCorrelation,
  createSessionFixture,
} from "./fixtures/logging-api-helpers.js";

/**
 * 补充库损坏可读降级，JSONL 仍可用且不变。
 */
test("补充库损坏可读降级，JSONL 仍可用且不变", async (t) => {
  const environment = await makeSandbox(t, { separateSqliteHome: true });
  const capture = captureLogger();
  const sessionId = "LOG_API_CORRUPT_SESSION_SENTINEL";
  const rolloutPath = await createSessionFixture(environment.home, {
    id: sessionId,
    title: "corrupt database synthetic title",
    cwd: "/synthetic/corrupt-project",
    message: "still available from JSONL",
  });
  const databasePath = path.join(environment.sqliteHome, "state_5.sqlite");
  createDatabase(databasePath, (db) =>
    db.exec("CREATE TABLE threads(id TEXT, title TEXT);"),
  );
  const corrupted = Buffer.from(await readFile(databasePath));
  corrupted.write("NOT_A_SQLITE_DB!", 0, "ascii");
  await writeFile(databasePath, corrupted);
  const fixtureFiles = [rolloutPath, databasePath];
  const before = await hashes(fixtureFiles);
  const { base } = await startServer(environment, capture.logger);

  const operationId = randomUUID();
  const list = await correlatedGet(
    base,
    capture.records,
    "/api/sessions",
    operationId,
  );
  assertCorrelation(list, { operationId, route: "sessions_list", status: 200 });
  assert.equal(
    list.body.length,
    1,
    "JSONL session list remains available when SQLite is corrupt",
  );
  assert.equal(list.body[0].sessionId, sessionId);
  await waitFor(
    () =>
      capture.records.some(
        (record) =>
          record.event === "sqlite_source_warning" &&
          record.database === "state_5.sqlite",
      ),
    "corrupt SQLite did not produce a safe source warning",
  );
  const warning = capture.records.find(
    (record) =>
      record.event === "sqlite_source_warning" &&
      record.database === "state_5.sqlite",
  );
  assert.equal(warning.level, "warn");
  assert.equal(warning.error_code, "sqlite_corrupt");
  assert.equal(warning.state, "degraded");
  const logText = capture.serialized.join("");
  assert.equal(logText.includes("file is not a database"), false);
  assert.equal(logText.includes(sessionId), false);
  assert.deepEqual(
    await hashes(fixtureFiles),
    before,
    "JSONL and corrupt SQLite fixture remain unchanged",
  );
});

/**
 * 只读会话 API 保持合成活动 WAL 和 SHM 的字节不变。
 */
test("只读会话 API 保持合成活动 WAL 和 SHM 的字节不变", async (t) => {
  const environment = await makeSandbox(t, { separateSqliteHome: true });
  const capture = captureLogger();
  const sessionId = "LOG_API_WAL_SESSION_SENTINEL";
  const rolloutPath = await createSessionFixture(environment.home, {
    id: sessionId,
    title: "WAL synthetic title",
    cwd: "/synthetic/wal-project",
    message: "read-only WAL data",
  });
  const databasePath = path.join(environment.sqliteHome, "state_5.sqlite");
  const writer = new DatabaseSync(databasePath);
  environment.databaseWriters.push(writer);
  writer.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE threads(id TEXT, name TEXT, title TEXT, cwd TEXT); ",
  );
  writer
    .prepare("INSERT INTO threads VALUES (?, ?, ?, ?)")
    .run(sessionId, "WAL title", "WAL title", "/synthetic/wal-project");
  const walPath = `${databasePath}-wal`;
  const shmPath = `${databasePath}-shm`;
  assert.equal(await pathExists(walPath), true);
  assert.equal(await pathExists(shmPath), true);
  const fixtureFiles = [rolloutPath, databasePath, walPath, shmPath];
  const before = await hashes(fixtureFiles);
  const { base } = await startServer(environment, capture.logger);

  const operationId = randomUUID();
  const list = await correlatedGet(
    base,
    capture.records,
    "/api/sessions",
    operationId,
  );
  assertCorrelation(list, { operationId, route: "sessions_list", status: 200 });
  assert.equal(list.body[0].title, "WAL title");
  assert.deepEqual(
    await hashes(fixtureFiles),
    before,
    "the read-only API must not alter active SQLite WAL/SHM companions",
  );
});

/**
 * 未配置 logger 的服务工厂不创建日志根。
 */
test("未配置 logger 的服务工厂不创建日志根", async (t) => {
  const environment = await makeSandbox(t);
  const sessionFile = await createSessionFixture(environment.home, {
    id: "LOG_API_DISABLED_SESSION",
    title: "disabled logger synthetic title",
    cwd: "/synthetic/disabled-project",
    message: "disabled logging fixture",
  });
  const before = await fileHash(sessionFile);
  const { base } = await startServer(environment, undefined);

  const health = await fetch(`${base}/api/logs/health`).then((response) =>
    response.json(),
  );
  assert.deepEqual(health, {
    logging: {
      enabled: false,
      healthy: false,
      queued: 0,
      dropped: 0,
      last_error_code: null,
    },
  });
  const disabled = await postEvents(base, [browserEvent()]);
  assert.equal(disabled.status, 503);
  assert.equal(disabled.json.code, "log_write_failed");
  assert.equal(await fileHash(sessionFile), before);
  assert.equal(
    (await readFile(sessionFile, "utf8")).includes("disabled logging fixture"),
    true,
  );
  assert.equal(
    await pathExists(
      path.join(
        environment.home,
        ".local",
        "state",
        "codex-trajectory-viewer",
        "logs",
      ),
    ),
    false,
  );
});
