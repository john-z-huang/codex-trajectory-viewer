import path from "node:path";
import { observeSources } from "../sources/index.js";
import {
  expectedCoverage,
  LIVE_CASES,
  ORIGINAL_TESTS,
} from "../cases/index.js";
import { LIMITS } from "../config/index.js";

export function createReport(ctx, frozen) {
  const report = {
    schemaVersion: 2,
    realData: true,
    sourceMode: frozen ? "frozen_sqlite" : "live",
    ...(frozen
      ? { sqliteCapture: frozen.capture, frozenSourceWritePermission: false }
      : {}),
    node: process.version,
    targets: ctx.targets.length,
    sourceWritePermission: false,
    limits: LIMITS,
    originalCases: ORIGINAL_TESTS.map((name, index) => ({
      original: index + 1,
      name,
      realCases: LIVE_CASES.filter((entry) => entry.original === index).map(
        (entry) => entry.id,
      ),
    })),
    expectedCoverage: expectedCoverage(ctx.targets.length),
    checks: ctx.checks,
  };
  return report;
}

export function recordMissingChecks(report, ctx, runnerFailure) {
  const observed = new Set(
    ctx.checks.map((row) => `${row.target}/${row.case}`),
  );
  for (const expected of report.expectedCoverage) {
    if (!observed.has(`${expected.target}/${expected.case}`))
      ctx.checks.push({
        target: expected.target,
        case: expected.case,
        original: expected.original,
        mode: expected.mode,
        status: "FAIL",
        code: "case_not_executed",
        durationMs: 0,
      });
  }
  if (runnerFailure)
    ctx.checks.push({
      target: "all",
      case: "runner.integrity",
      mode: "harness",
      status: "FAIL",
      code: "runner_failed",
      durationMs: 0,
    });
}

export async function finishReport({ report, ctx, before, config, base, fs }) {
  const after = await observeSources(fs, config);
  const files = new Set([...before.keys(), ...after.keys()]);
  report.sourceObservation = {
    files: files.size,
    unchanged: [...files].filter((file) => before.get(file) === after.get(file))
      .length,
    changedOrConcurrent: [...files].filter(
      (file) => before.get(file) !== after.get(file),
    ).length,
    attribution: "metadata_observation_only_not_proof_of_causality",
  };
  report.tools = ctx.calls;
  report.staleRetries = ctx.retryCount;
  report.totals = Object.fromEntries(
    ["PASS", "FAIL", "SKIP"].map((status) => [
      status.toLowerCase(),
      ctx.checks.filter((row) => row.status === status).length,
    ]),
  );
  report.status = reportStatus(report.totals);
  const reportFile = path.join(base, "report.json");
  await fs.writeFile(reportFile, JSON.stringify(report, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  process.stdout.write(
    JSON.stringify({
      status: report.status,
      targets: report.targets,
      totals: report.totals,
      expectedCases: report.expectedCoverage.length,
      reportFile,
    }) + "\n",
  );
  process.exitCode = reportExitCode(report.totals);
}

function reportStatus(totals) {
  if (totals.fail) return "FAIL";
  if (totals.skip) return "PARTIAL";
  return "PASS";
}

function reportExitCode(totals) {
  if (totals.fail) return 1;
  if (totals.skip) return 2;
  return 0;
}
