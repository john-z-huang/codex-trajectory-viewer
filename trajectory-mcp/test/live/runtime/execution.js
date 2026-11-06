import { fileURLToPath } from "node:url";
import { expect, validatePermissionArguments } from "../config/index.js";
import { observeSources, validateFrozenSource } from "../sources/index.js";
import { createReport, recordMissingChecks, finishReport } from "./report.js";

function validateRuntimePermissions(config, base) {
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
}

async function runSuite(ctx, frozen) {
  const [{ run }, { setLiveContext }] = await Promise.all([
    import("node:test"),
    import("./context.js"),
  ]);
  let runnerFailure = false;
  try {
    expect(
      !frozen?.capture.databases.some((row) => row.status === "FAIL"),
      "snapshot_capture_failed",
    );
    await ctx.open();
    setLiveContext(ctx);
    // 不启用默认 reporter，避免序列化 SDK 正文、异常和堆栈；仅输出脱敏检查行。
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
  }
  return runnerFailure;
}

export async function executeRestricted(
  config,
  base,
  fs,
  snapshotSqlite = false,
) {
  validateRuntimePermissions(config, base);
  const { LiveContext } = await import("./context.js");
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
  const report = createReport(ctx, frozen);
  const before = await observeSources(fs, config);
  const runnerFailure = await runSuite(ctx, frozen);
  recordMissingChecks(report, ctx, runnerFailure);
  await finishReport({ report, ctx, before, config, base, fs });
}
