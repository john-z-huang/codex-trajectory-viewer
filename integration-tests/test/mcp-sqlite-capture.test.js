import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import {
  captureSQLite,
  safeCaptureReport,
} from "../../trajectory-mcp/test/live/capture-sqlite.js";
import { withSQLiteSnapshot } from "../../trajectory-server/server-dist/sqlite-snapshot.js";

test("private I/O ENOENT is a capture failure when the original fixed database still exists", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ctv-capture-enoent-"));
  t.after(async () => {
    await fs.chmod(path.join(root, "source"), 0o700).catch(() => undefined);
    await fs.rm(root, { recursive: true, force: true });
  });
  const original = path.join(root, "synthetic-original");
  await fs.mkdir(original);
  await fs.writeFile(path.join(original, "state_5.sqlite"), "synthetic");
  const report = await captureSQLite(
    { sqliteHome: original },
    root,
    fs,
    async () => {
      throw Object.assign(new Error("private copy unavailable"), {
        code: "ENOENT",
      });
    },
  );
  assert.deepEqual(
    report.databases.map((row) => row.status),
    ["FAIL", "SKIP", "SKIP"],
  );
  assert.equal(report.databases[0].code, "snapshot_capture_failed");
});

test("only the helper's validated attempt is published, with no WAL retained from a discarded attempt", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "ctv-capture-attempts-"),
  );
  t.after(async () => {
    await fs.chmod(path.join(root, "source"), 0o700).catch(() => undefined);
    await fs.rm(root, { recursive: true, force: true });
  });
  await captureSQLite({}, root, fs, async (database, options, read) => {
    const synthetic = path.join(options.tempRoot, database);
    await fs.writeFile(synthetic, "discarded");
    await fs.writeFile(synthetic + "-wal", "discarded-wal");
    await read(synthetic);
    assert.equal(
      (await fs.readdir(path.join(root, "source"))).includes(database),
      false,
    );
    await fs.writeFile(synthetic, "validated");
    await fs.rm(synthetic + "-wal");
    const value = await read(synthetic);
    assert.equal(
      (await fs.readdir(path.join(root, "source"))).includes(database),
      false,
    );
    return { value };
  });
  assert.deepEqual((await fs.readdir(path.join(root, "source"))).sort(), [
    "goals_1.sqlite",
    "state_5.sqlite",
    "thread_history_1.sqlite",
  ]);
  assert.equal(
    await fs.readFile(path.join(root, "source", "state_5.sqlite"), "utf8"),
    "validated",
  );
});

test("frozen capture retains consistent synthetic WAL bytes, seals sources, and marks only missing databases SKIP", async (t) => {
  const temp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "ctv-capture-synthetic-")),
  );
  const home = path.join(temp, "home"),
    root = path.join(temp, "capture"),
    cache = path.join(temp, "cache");
  for (const directory of [home, root, cache])
    await fs.mkdir(directory, { mode: 0o700 });
  t.after(async () => {
    await fs.chmod(path.join(root, "source"), 0o700).catch(() => undefined);
    await fs.rm(temp, { recursive: true, force: true });
  });
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  t.after(() => db.close());
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE synthetic(value TEXT); INSERT INTO synthetic VALUES('before');",
  );
  const before = await fs.readFile(path.join(home, "state_5.sqlite-wal"));
  const report = await captureSQLite(
    { home, sqliteHome: home },
    root,
    fs,
    withSQLiteSnapshot,
  );
  assert.deepEqual(
    report.databases.map((row) => row.status),
    ["PASS", "SKIP", "SKIP"],
  );
  assert.deepEqual(
    await fs.readFile(path.join(home, "state_5.sqlite-wal")),
    before,
  );
  db.exec("UPDATE synthetic SET value='after';");
  const source = path.join(root, "source");
  assert.equal((await fs.stat(source)).mode & 0o777, 0o500);
  for (const file of await fs.readdir(source))
    assert.equal((await fs.stat(path.join(source, file))).mode & 0o777, 0o400);
  const result = await withSQLiteSnapshot(
    "state_5.sqlite",
    { codexHome: home, sqliteHome: source, tempRoot: cache },
    (snapshot) => {
      const frozen = new DatabaseSync(snapshot, { readOnly: true });
      try {
        return frozen.prepare("SELECT value FROM synthetic").get().value;
      } finally {
        frozen.close();
      }
    },
  );
  assert.equal(result.value, "before");
  assert.equal((await fs.readdir(root)).includes("work"), false);
});

test("capture failures remain FAIL and report sanitization strips secrets and rejects unknown status codes", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ctv-capture-guard-"));
  t.after(async () => {
    await fs.chmod(path.join(root, "source"), 0o700).catch(() => undefined);
    await fs.rm(root, { recursive: true, force: true });
  });
  const secret = "PRIVATE_SOURCE_/never/read/this";
  const report = await captureSQLite(
    { home: secret, sqliteHome: secret },
    root,
    fs,
    async () => {
      throw Object.assign(new Error(secret), {
        code: "SQLITE_BUSY",
        details: secret,
      });
    },
  );
  assert.ok(
    report.databases.every(
      (row) => row.status === "FAIL" && row.code === "snapshot_capture_failed",
    ),
  );
  assert.equal(JSON.stringify(report).includes(secret), false);
  assert.equal(
    JSON.stringify(safeCaptureReport({ ...report, secret })).includes(secret),
    false,
  );
  assert.throws(
    () =>
      safeCaptureReport({
        ...report,
        databases: report.databases.map((row) => ({ ...row, code: secret })),
      }),
    { code: "invalid_capture_report" },
  );
});
