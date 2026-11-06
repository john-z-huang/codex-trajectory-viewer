import test from "node:test";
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
import { expectedCoverage } from "../../trajectory-mcp/test/live/coverage.js";

test(
  "the complete real-suite harness runs only synthetic sources in CI tests and preserves bytes, identities and redaction",
  { skip: Number(process.versions.node.split(".")[0]) < 24, timeout: 120000 },
  async (t) => {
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
    for (let index = 0; index < ids.length; index++) {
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
    const state = new DatabaseSync(path.join(sqliteHome, "state_5.sqlite"));
    state.exec("CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT)");
    for (const id of ids)
      state
        .prepare("INSERT INTO threads VALUES(?,?,?)")
        .run(id, secret, "/synthetic/complete-suite");
    state.close();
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
          Buffer.from(
            Array.from({ length: 7001 }, (_, offset) => offset % 256),
          ),
          secret,
        );
    }
    history.close();
    const goals = new DatabaseSync(path.join(sqliteHome, "goals_1.sqlite"));
    goals.exec("CREATE TABLE thread_goals(thread_id TEXT,content TEXT)");
    goals.close();
    const targets = path.join(temp, "targets.json");
    await writeFile(
      targets,
      JSON.stringify({
        root: { sessionId: ids[0], threadId: ids[0] },
        subagents: [{ sessionId: ids[1], threadId: ids[1] }],
      }),
    );
    const hashes = async () => {
      const result = {};
      for (const directory of [path.join(home, "sessions"), sqliteHome])
        for (const filename of await readdir(directory))
          result[path.join(directory, filename)] = createHash("sha256")
            .update(await readFile(path.join(directory, filename)))
            .digest("hex");
      return result;
    };
    const before = await hashes();
    const runner = fileURLToPath(
      new URL("../../trajectory-mcp/test/live/runner.js", import.meta.url),
    );
    for (const snapshotSqlite of [false, true]) {
      const child = spawn(
        process.execPath,
        [
          runner,
          "--allow-real-data",
          "--targets",
          targets,
          ...(snapshotSqlite ? ["--snapshot-sqlite"] : []),
        ],
        {
          env: {
            ...process.env,
            CI: "",
            CODEX_HOME: home,
            CODEX_SQLITE_HOME: sqliteHome,
            TMPDIR: temp,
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
      const code = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      });
      assert.equal(
        code,
        2,
        "The synthetic target has explicit unsupported prerequisites, but no failed case",
      );
      assert.equal(stderr, "");
      assert.doesNotMatch(stdout, new RegExp(secret));
      for (const id of ids) assert.equal(stdout.includes(id), false);
      const output = stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const summary = output.at(-1);
      assert.equal(summary.status, "PARTIAL");
      assert.equal(summary.totals.fail, 0);
      assert.equal(summary.expectedCases, expectedCoverage(2).length);
      assert.ok(summary.reportFile.startsWith(temp + path.sep));
      const serialized = await readFile(summary.reportFile, "utf8");
      assert.equal(serialized.includes(secret), false);
      for (const id of ids) assert.equal(serialized.includes(id), false);
      const report = JSON.parse(serialized);
      assert.equal(
        report.sourceMode,
        snapshotSqlite ? "frozen_sqlite" : "live",
      );
      if (snapshotSqlite) {
        assert.equal(report.sqliteCapture.databases.length, 3);
        assert.ok(
          report.sqliteCapture.databases.every((row) => row.status === "PASS"),
        );
        assert.equal(
          report.sqliteCapture.consistency,
          "per_database_capture_not_atomic_across_databases_or_jsonl",
        );
        assert.equal(
          (await readdir(temp)).some((name) =>
            name.startsWith("ctv-mcp-frozen-"),
          ),
          false,
        );
      }
      assert.deepEqual(await readdir(path.dirname(summary.reportFile)), [
        "report.json",
      ]);
      assert.deepEqual(report.expectedCoverage, expectedCoverage(2));
      assert.equal(report.originalCases.length, 9);
      assert.ok(Object.values(report.tools).every((count) => count > 0));
      for (const target of ["root", "subagent-1"]) {
        for (const name of [
          "rollout.keyed_event_projection",
          "rollout.discriminator_event_projection",
          "rollout.malformed_line_preserved",
          "rollout.empty_line_preserved",
          "rollout.literal_search_and_eof",
          "rollout.multibyte_chunk_boundaries",
          "sqlite.split_fields_merge",
          "sqlite.full_text_reconstruction",
          "sqlite.blob_reconstruction",
          "sqlite.long_column_post",
        ])
          assert.ok(
            report.checks.some(
              (row) =>
                row.target === target &&
                row.case === name &&
                row.status === "PASS",
            ),
            `Expected synthetic coverage: ${target}/${name}`,
          );
      }
      for (const name of [
        "fault.redirect_rejected",
        "fault.body_timeout",
        "fault.body_cancellation",
        "fault.finite_concurrency_and_queue",
      ])
        assert.ok(
          report.checks.some(
            (row) =>
              row.case === name &&
              row.status === "PASS" &&
              row.mode === "fault_injection",
          ),
        );
    }
    const wrongThread = "00000000-0000-4000-8000-000000000099";
    await writeFile(
      targets,
      JSON.stringify({
        root: { sessionId: ids[0], threadId: wrongThread },
        subagents: [{ sessionId: ids[1], threadId: ids[1] }],
      }),
    );
    const invalid = spawn(
      process.execPath,
      [runner, "--allow-real-data", "--targets", targets],
      {
        env: {
          ...process.env,
          CI: "",
          CODEX_HOME: home,
          CODEX_SQLITE_HOME: sqliteHome,
          TMPDIR: temp,
          NODE_OPTIONS: "",
          CTV_MCP_REAL_RUN_BASE: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    t.after(() => {
      if (invalid.exitCode === null) invalid.kill("SIGTERM");
    });
    let failedOutput = "",
      failedErrors = "";
    invalid.stdout.on("data", (chunk) => {
      failedOutput += chunk;
    });
    invalid.stderr.on("data", (chunk) => {
      failedErrors += chunk;
    });
    const invalidCode = await new Promise((resolve, reject) => {
      invalid.once("error", reject);
      invalid.once("exit", resolve);
    });
    assert.equal(
      invalidCode,
      1,
      "A wrong configured thread ID must fail rather than silently pass",
    );
    assert.equal(failedErrors, "");
    assert.equal(failedOutput.includes(secret), false);
    assert.equal(failedOutput.includes(wrongThread), false);
    const failedRows = failedOutput
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.ok(
      failedRows.some(
        (row) =>
          row.target === "root" &&
          row.case === "identity.natural_and_opaque_reference" &&
          row.status === "FAIL" &&
          row.code === "sqlite_thread_identity",
      ),
    );
    assert.deepEqual(
      await hashes(),
      before,
      "Synthetic source file set and bytes changed",
    );
    // An active synthetic rollback journal prevents a consistent capture.
    // This must fail before the suite and still remove every private raw copy.
    const journal = path.join(sqliteHome, "state_5.sqlite-journal");
    await writeFile(journal, secret);
    const failedCapture = spawn(
      process.execPath,
      [runner, "--allow-real-data", "--snapshot-sqlite", "--targets", targets],
      {
        env: {
          ...process.env,
          CI: "",
          CODEX_HOME: home,
          CODEX_SQLITE_HOME: sqliteHome,
          TMPDIR: temp,
          NODE_OPTIONS: "",
          CTV_MCP_REAL_RUN_BASE: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let captureOutput = "",
      captureErrors = "";
    failedCapture.stdout.on("data", (chunk) => {
      captureOutput += chunk;
    });
    failedCapture.stderr.on("data", (chunk) => {
      captureErrors += chunk;
    });
    const captureExit = await new Promise((resolve, reject) => {
      failedCapture.once("error", reject);
      failedCapture.once("exit", resolve);
    });
    assert.equal(captureExit, 1);
    assert.equal(captureErrors, "");
    assert.equal(captureOutput.includes(secret), false);
    const captureSummary = JSON.parse(captureOutput.trim().split("\n").at(-1));
    const captureReport = JSON.parse(
      await readFile(captureSummary.reportFile, "utf8"),
    );
    assert.equal(captureReport.sourceMode, "frozen_sqlite");
    assert.equal(captureReport.status, "FAIL");
    assert.deepEqual(captureReport.sqliteCapture.databases[0], {
      database: "state_5.sqlite",
      status: "FAIL",
      code: "snapshot_capture_failed",
    });
    assert.ok(Object.values(captureReport.tools).every((count) => count === 0));
    assert.equal(
      (await readdir(temp)).some((name) => name.startsWith("ctv-mcp-frozen-")),
      false,
    );
    assert.deepEqual(await readdir(path.dirname(captureSummary.reportFile)), [
      "report.json",
    ]);
    assert.equal(await readFile(journal, "utf8"), secret);
    const interrupted = spawn(
      process.execPath,
      [runner, "--allow-real-data", "--snapshot-sqlite", "--targets", targets],
      {
        env: {
          ...process.env,
          CI: "",
          CODEX_HOME: home,
          CODEX_SQLITE_HOME: sqliteHome,
          TMPDIR: temp,
          NODE_OPTIONS: "",
          CTV_MCP_REAL_RUN_BASE: "",
        },
        stdio: ["ignore", "ignore", "ignore"],
      },
    );
    const interruptedExit = new Promise((resolve, reject) => {
      interrupted.once("error", reject);
      interrupted.once("exit", resolve);
    });
    let captureObserved = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      if (
        (await readdir(temp)).some((name) => name.startsWith("ctv-mcp-frozen-"))
      ) {
        captureObserved = true;
        break;
      }
      if (interrupted.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(captureObserved, true);
    interrupted.kill("SIGTERM");
    assert.equal(await interruptedExit, 1);
    for (const directory of await readdir(temp)) {
      assert.equal(directory.startsWith("ctv-mcp-frozen-"), false);
      if (directory.startsWith("ctv-mcp-real-"))
        assert.ok(
          (await readdir(path.join(temp, directory))).every(
            (name) => name === "report.json",
          ),
        );
    }
  },
);
