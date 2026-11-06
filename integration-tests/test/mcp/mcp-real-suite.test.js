import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { writeFile, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { expectedCoverage } from "../../../trajectory-mcp/test/live/cases/index.js";
import {
  fixture,
  hashes,
  options,
  startRunner,
  readReport,
  writeTargets,
  waitForCapture,
} from "./fixtures/real-suite.js";

const sourceCases = [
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
];
const faultCases = [
  "fault.redirect_rejected",
  "fault.body_timeout",
  "fault.body_cancellation",
  "fault.finite_concurrency_and_queue",
];

// 两种来源模式共享同一组明确契约；每种模式仍有独立 fixture 与执行结果。
function assertCoverage(report) {
  assert.deepEqual(report.expectedCoverage, expectedCoverage(2));
  assert.equal(report.originalCases.length, 9);
  assert.ok(Object.values(report.tools).every((count) => count > 0));
  for (const target of ["root", "subagent-1"]) {
    for (const name of sourceCases) {
      assert.ok(
        report.checks.some(
          (row) =>
            row.target === target && row.case === name && row.status === "PASS",
        ),
        `Expected synthetic coverage: ${target}/${name}`,
      );
    }
  }
  for (const name of faultCases) {
    assert.ok(
      report.checks.some(
        (row) =>
          row.case === name &&
          row.status === "PASS" &&
          row.mode === "fault_injection",
      ),
    );
  }
}

test(
  "真实来源套件保留合成来源原字节，并报告全部契约且不泄露私有值",
  options,
  async (t) => {
    const source = await fixture(t);
    const before = await hashes(source);
    const output = await startRunner(t, source).finished;
    const { summary, serialized, report } = await readReport(output);
    assert.equal(
      output.code,
      2,
      "Unsupported synthetic prerequisites produce PARTIAL without failures",
    );
    assert.equal(output.stderr, "");
    for (const secret of [source.secret, ...source.ids]) {
      assert.equal(output.stdout.includes(secret), false);
      assert.equal(serialized.includes(secret), false);
    }
    assert.equal(summary.status, "PARTIAL");
    assert.equal(summary.totals.fail, 0);
    assert.equal(summary.expectedCases, expectedCoverage(2).length);
    assert.ok(summary.reportFile.startsWith(source.temp + path.sep));
    assert.equal(report.sourceMode, "live");
    assertCoverage(report);
    assert.deepEqual(await readdir(path.dirname(summary.reportFile)), [
      "report.json",
    ]);
    assert.deepEqual(await hashes(source), before);
  },
);

test("冻结 SQLite 套件执行相同契约，并删除私有快照", options, async (t) => {
  const source = await fixture(t);
  const before = await hashes(source);
  const output = await startRunner(t, source, ["--snapshot-sqlite"]).finished;
  const { summary, serialized, report } = await readReport(output);
  assert.equal(output.code, 2);
  assert.equal(output.stderr, "");
  for (const secret of [source.secret, ...source.ids]) {
    assert.equal(output.stdout.includes(secret), false);
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(summary.status, "PARTIAL");
  assert.equal(summary.totals.fail, 0);
  assert.equal(summary.expectedCases, expectedCoverage(2).length);
  assert.ok(summary.reportFile.startsWith(source.temp + path.sep));
  assert.equal(report.sourceMode, "frozen_sqlite");
  assert.equal(report.sqliteCapture.databases.length, 3);
  assert.ok(
    report.sqliteCapture.databases.every((row) => row.status === "PASS"),
  );
  assert.equal(
    report.sqliteCapture.consistency,
    "per_database_capture_not_atomic_across_databases_or_jsonl",
  );
  assert.equal(
    (await readdir(source.temp)).some((name) =>
      name.startsWith("ctv-mcp-frozen-"),
    ),
    false,
  );
  assert.deepEqual(await readdir(path.dirname(summary.reportFile)), [
    "report.json",
  ]);
  assertCoverage(report);
  assert.deepEqual(await hashes(source), before);
});

test(
  "配置的 thread ID 错误时身份校验失败，且不泄露该 ID",
  options,
  async (t) => {
    const source = await fixture(t);
    const wrongThread = "00000000-0000-4000-8000-000000000099";
    await writeTargets(source, wrongThread);
    const before = await hashes(source);
    const output = await startRunner(t, source).finished;
    const { rows } = await readReport(output);
    assert.equal(output.code, 1);
    assert.equal(output.stderr, "");
    assert.equal(output.stdout.includes(source.secret), false);
    assert.equal(output.stdout.includes(wrongThread), false);
    assert.ok(
      rows.some(
        (row) =>
          row.target === "root" &&
          row.case === "identity.natural_and_opaque_reference" &&
          row.status === "FAIL" &&
          row.code === "sqlite_thread_identity",
      ),
    );
    assert.deepEqual(await hashes(source), before);
  },
);

test(
  "缺少 thread 身份证据时标记 SKIP，不得静默变成 PASS",
  options,
  async (t) => {
    const source = await fixture(t);
    const state = new DatabaseSync(
      path.join(source.sqliteHome, "state_5.sqlite"),
    );
    state.prepare("DELETE FROM threads WHERE id = ?").run(source.ids[0]);
    state.close();
    const before = await hashes(source);
    const output = await startRunner(t, source).finished;
    const { report } = await readReport(output);
    assert.equal(output.code, 2);
    assert.equal(output.stderr, "");
    assert.ok(
      report.checks.some(
        (row) =>
          row.target === "root" &&
          row.case === "identity.natural_and_opaque_reference" &&
          row.status === "SKIP" &&
          row.code === "thread_identity_unavailable",
      ),
    );
    assert.deepEqual(await hashes(source), before);
  },
);

test("捕获失败在调用工具前报告，并删除全部私有原始副本", options, async (t) => {
  const source = await fixture(t);
  const journal = path.join(source.sqliteHome, "state_5.sqlite-journal");
  // 合成活跃 journal 阻止一致性捕获，不能把这种失败报告成缺库。
  await writeFile(journal, source.secret);
  const before = await hashes(source);
  const output = await startRunner(t, source, ["--snapshot-sqlite"]).finished;
  const { summary, report } = await readReport(output);
  assert.equal(output.code, 1);
  assert.equal(output.stderr, "");
  assert.equal(output.stdout.includes(source.secret), false);
  assert.equal(report.sourceMode, "frozen_sqlite");
  assert.equal(report.status, "FAIL");
  assert.deepEqual(report.sqliteCapture.databases[0], {
    database: "state_5.sqlite",
    status: "FAIL",
    code: "snapshot_capture_failed",
  });
  assert.ok(Object.values(report.tools).every((count) => count === 0));
  assert.equal(
    (await readdir(source.temp)).some((name) =>
      name.startsWith("ctv-mcp-frozen-"),
    ),
    false,
  );
  assert.deepEqual(await readdir(path.dirname(summary.reportFile)), [
    "report.json",
  ]);
  assert.equal(await readFile(journal, "utf8"), source.secret);
  assert.deepEqual(await hashes(source), before);
});

test("中断捕获会终止其子进程，并删除私有运行数据", options, async (t) => {
  const source = await fixture(t);
  await writeFile(
    path.join(source.sqliteHome, "state_5.sqlite-journal"),
    source.secret,
  );
  const before = await hashes(source);
  const running = startRunner(t, source, ["--snapshot-sqlite"]);
  assert.equal(await waitForCapture(source, running.child), true);
  running.child.kill("SIGTERM");
  const output = await running.finished;
  assert.equal(output.code, 1);
  for (const directory of await readdir(source.temp)) {
    assert.equal(directory.startsWith("ctv-mcp-frozen-"), false);
    if (directory.startsWith("ctv-mcp-real-")) {
      assert.ok(
        (await readdir(path.join(source.temp, directory))).every(
          (name) => name === "report.json",
        ),
      );
    }
  }
  assert.deepEqual(await hashes(source), before);
});
