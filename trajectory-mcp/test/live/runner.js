import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import {
  cleanEnvironment,
  expect,
  inside,
  loadConfiguration,
  LocalFailure,
  observeSources,
  parseLocalArgs,
  validatePermissionArguments,
} from "./safety.js";
import { expectedCoverage, LIVE_CASES, ORIGINAL_TESTS } from "./coverage.js";
import { validateFrozenSource } from "./capture-sqlite.js";

const entry = fileURLToPath(import.meta.url);

export async function executeRestricted(
  config,
  base,
  fs,
  snapshotSqlite = false,
) {
  validatePermissionArguments(process.execArgv, base);
  expect(
    !process.env.NODE_OPTIONS &&
      !process.env.NODE_V8_COVERAGE &&
      !process.env.NODE_REDIRECT_WARNINGS &&
      !process.env.NODE_COMPILE_CACHE,
    "unsafe_node_environment",
  );
  expect(
    process.permission &&
      !process.permission.has("fs.write", config.home) &&
      !process.permission.has("fs.write", config.sqliteHome),
    "source_write_permission",
  );
  const [{ run }, { LiveContext, LIMITS, setLiveContext }] = await Promise.all([
    import("node:test"),
    import("./context.js"),
  ]);
  const frozen = snapshotSqlite
    ? await validateFrozenSource(
        process.env.CTV_MCP_SQLITE_CAPTURE_ROOT,
        config,
        base,
        fs,
      )
    : undefined;
  const ctx = new LiveContext(
    frozen ? { ...config, sqliteHome: frozen.source } : config,
    base,
  );
  ctx.emit = (row) => process.stdout.write(JSON.stringify(row) + "\n");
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
  const before = await observeSources(fs, config);
  let runnerFailure = false;
  try {
    expect(
      !frozen?.capture.databases.some((row) => row.status === "FAIL"),
      "snapshot_capture_failed",
    );
    await ctx.open();
    setLiveContext(ctx);
    // No default TAP/spec reporter: failed SDK results, errors and stacks are
    // never serialized. The suite emits only its fixed, allowlisted rows above.
    for await (const event of run({
      files: [fileURLToPath(new URL("./suite.js", import.meta.url))],
      isolation: "none",
      concurrency: false,
    })) {
      if (
        event.type === "test:fail" &&
        !ctx.checks.some((row) => row.status === "FAIL")
      )
        runnerFailure = true;
    }
  } catch {
    runnerFailure = true;
  } finally {
    try {
      await ctx.close();
    } catch {
      runnerFailure = true;
    }
    setLiveContext(undefined);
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
    const after = await observeSources(fs, config);
    const files = new Set([...before.keys(), ...after.keys()]);
    report.sourceObservation = {
      files: files.size,
      unchanged: [...files].filter(
        (file) => before.get(file) === after.get(file),
      ).length,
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
    report.status = report.totals.fail
      ? "FAIL"
      : report.totals.skip
        ? "PARTIAL"
        : "PASS";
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
    process.exitCode = report.totals.fail ? 1 : report.totals.skip ? 2 : 0;
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseLocalArgs(argv);
  expect(Number(process.versions.node.split(".")[0]) >= 24, "node_24_required");
  const fs = await import("node:fs/promises");
  const config = await loadConfiguration(args, fs);
  const existingBase = process.env.CTV_MCP_REAL_RUN_BASE;
  if (existingBase) {
    const base = await fs.realpath(existingBase);
    const info = await fs.lstat(base);
    expect(
      info.isDirectory() &&
        !info.isSymbolicLink() &&
        (info.mode & 0o777) === 0o700 &&
        (!process.getuid || info.uid === process.getuid()),
      "unsafe_runtime_directory",
    );
    expect(
      !inside(base, config.home) &&
        !inside(config.home, base) &&
        !inside(base, config.sqliteHome) &&
        !inside(config.sqliteHome, base),
      "runtime_overlaps_source",
    );
    await executeRestricted(config, base, fs, args.snapshotSqlite);
    return;
  }
  expect(!process.permission, "unexpected_permission_environment");
  const temp = await fs.realpath(os.tmpdir());
  expect(
    !inside(temp, config.home) && !inside(temp, config.sqliteHome),
    "temporary_directory_inside_source",
  );
  const base = await fs.mkdtemp(path.join(temp, "ctv-mcp-real-"));
  await fs.chmod(base, 0o700);
  const runtime = path.join(base, "runtime");
  await fs.mkdir(runtime, { mode: 0o700 });
  let captureRoot;
  let activeChild;
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    activeChild?.kill("SIGTERM");
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    expect(!interrupted, "run_interrupted");
    if (args.snapshotSqlite) {
      captureRoot = await fs.mkdtemp(path.join(temp, "ctv-mcp-frozen-"));
      await fs.chmod(captureRoot, 0o700);
      const capture = spawn(
        process.execPath,
        [
          "--permission",
          "--allow-fs-read=*",
          `--allow-fs-write=${captureRoot}`,
          fileURLToPath(new URL("./capture-sqlite.js", import.meta.url)),
          "--allow-real-data",
          "--snapshot-sqlite",
          "--targets",
          args.targets,
        ],
        {
          env: {
            ...cleanEnvironment(),
            CTV_MCP_SQLITE_CAPTURE_ROOT: captureRoot,
            TMPDIR: captureRoot,
          },
          shell: false,
          stdio: ["ignore", "ignore", "pipe"],
        },
      );
      activeChild = capture;
      capture.stderr.resume();
      const captured = await new Promise((resolve, reject) => {
        capture.once("error", reject);
        capture.once("exit", resolve);
      });
      expect(captured === 0, "snapshot_capture_failed");
    }
    expect(!interrupted, "run_interrupted");
    const child = spawn(
      process.execPath,
      [
        "--permission",
        "--allow-fs-read=*",
        `--allow-fs-write=${base}`,
        "--allow-child-process",
        entry,
        "--allow-real-data",
        "--targets",
        args.targets,
        ...(args.snapshotSqlite ? ["--snapshot-sqlite"] : []),
      ],
      {
        env: {
          ...cleanEnvironment(),
          CTV_MCP_REAL_RUN_BASE: base,
          CTV_MCP_SQLITE_CAPTURE_ROOT: captureRoot ?? "",
          TMPDIR: runtime,
        },
        shell: false,
        stdio: ["ignore", "inherit", "pipe"],
      },
    );
    activeChild = child;
    child.stderr.resume();
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    if (captureRoot) {
      await fs
        .chmod(path.join(captureRoot, "source"), 0o700)
        .catch(() => undefined);
      await fs.rm(captureRoot, { recursive: true, force: true });
    }
    await fs.rm(runtime, { recursive: true, force: true });
  }
}

export function reportPreflightFailure(error) {
  process.stdout.write(
    JSON.stringify({
      status: "FAIL",
      code: error instanceof LocalFailure ? error.code : "preflight_failed",
    }) + "\n",
  );
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
)
  main().catch(reportPreflightFailure);
