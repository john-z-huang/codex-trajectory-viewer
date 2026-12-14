import path from "node:path";
import { constants } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  DATABASES,
  expect,
  inside,
  loadConfiguration,
  parseLocalArgs,
  validatePermissionArguments,
} from "../config/index.js";

export function safeCaptureReport(value) {
  const timestamp = (text) => {
    expect(
      typeof text === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text),
      "invalid_capture_report",
    );
    return text;
  };
  expect(
    Array.isArray(value?.databases) &&
      value.databases.length === DATABASES.length,
    "invalid_capture_report",
  );
  const databases = DATABASES.map((database, index) => {
    const row = value.databases[index];
    expect(
      row?.database === database &&
        ["PASS", "SKIP", "FAIL"].includes(row.status),
      "invalid_capture_report",
    );
    const expectedCodes = {
      PASS: "captured",
      SKIP: "database_missing",
      FAIL: "snapshot_capture_failed",
    };
    expect(row.code === expectedCodes[row.status], "invalid_capture_report");
    return { database, status: row.status, code: row.code };
  });
  return {
    startedAt: timestamp(value.startedAt),
    finishedAt: timestamp(value.finishedAt),
    consistency: "per_database_capture_not_atomic_across_databases_or_jsonl",
    databases,
  };
}

async function stageSnapshotFiles(snapshot, work, fs) {
  const staged = await fs.mkdtemp(path.join(work, "capture-attempt-"));
  for (const suffix of ["", "-wal"]) {
    const destination = path.join(staged, path.basename(snapshot) + suffix);
    try {
      await fs.copyFile(
        snapshot + suffix,
        destination,
        constants.COPYFILE_EXCL,
      );
      await fs.chmod(destination, 0o400);
    } catch (error) {
      if (suffix === "-wal" && error.code === "ENOENT") continue;
      throw error;
    }
  }
  return staged;
}

async function publishSnapshotFiles(captured, source, fs) {
  for (const filename of await fs.readdir(captured))
    await fs.rename(path.join(captured, filename), path.join(source, filename));
}

async function sourceStillMissing(error, sourceFile, fs) {
  if (error.code !== "ENOENT") return false;
  try {
    await fs.lstat(sourceFile);
    return false;
  } catch (sourceError) {
    return sourceError.code === "ENOENT";
  }
}

async function captureDatabase(database, context) {
  const { config, source, work, fs, withSQLiteSnapshot } = context;
  try {
    // 每次尝试独立暂存；仅在 helper 完成最后一次来源指纹校验后发布。
    const captured = await withSQLiteSnapshot(
      database,
      {
        codexHome: config.home,
        sqliteHome: config.sqliteHome,
        tempRoot: work,
      },
      (snapshot) => stageSnapshotFiles(snapshot, work, fs),
    );
    await publishSnapshotFiles(captured.value, source, fs);
    return { database, status: "PASS", code: "captured" };
  } catch (error) {
    const missing = await sourceStillMissing(
      error,
      path.join(config.sqliteHome, database),
      fs,
    );
    for (const suffix of ["", "-wal"])
      await fs.rm(path.join(source, database + suffix), { force: true });
    // 只有原始固定库确实缺失才 SKIP；私有 I/O 错误不能伪装为缺少数据。
    return {
      database,
      status: missing ? "SKIP" : "FAIL",
      code: missing ? "database_missing" : "snapshot_capture_failed",
    };
  }
}

export async function captureSQLite(config, root, fs, withSQLiteSnapshot) {
  const source = path.join(root, "source");
  const work = path.join(root, "work");
  await fs.mkdir(source, { mode: 0o700 });
  await fs.mkdir(work, { mode: 0o700 });
  const report = { startedAt: new Date().toISOString(), databases: [] };
  try {
    for (const database of DATABASES)
      report.databases.push(
        await captureDatabase(database, {
          config,
          source,
          work,
          fs,
          withSQLiteSnapshot,
        }),
      );
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
  await fs.chmod(source, 0o500);
  report.finishedAt = new Date().toISOString();
  const sanitized = safeCaptureReport(report);
  await fs.writeFile(
    path.join(root, "capture.json"),
    JSON.stringify(sanitized),
    { mode: 0o400, flag: "wx" },
  );
  return sanitized;
}

export async function validateFrozenSource(root, config, base, fs) {
  const resolved = await fs.realpath(root);
  const info = await fs.lstat(root);
  expect(
    resolved === root &&
      info.isDirectory() &&
      !info.isSymbolicLink() &&
      (info.mode & 0o777) === 0o700 &&
      (!process.getuid || info.uid === process.getuid()),
    "unsafe_capture_directory",
  );
  for (const protectedRoot of [base, config.home, config.sqliteHome])
    expect(
      !inside(root, protectedRoot) && !inside(protectedRoot, root),
      "capture_overlaps_source_or_runtime",
    );
  const source = path.join(root, "source");
  await validateFrozenFiles(source, fs);
  expect(
    process.permission && !process.permission.has("fs.write", source),
    "frozen_source_write_permission",
  );
  const capture = safeCaptureReport(
    JSON.parse(await fs.readFile(path.join(root, "capture.json"), "utf8")),
  );
  return { source, capture };
}

async function main() {
  const args = parseLocalArgs(process.argv.slice(2));
  expect(args.snapshotSqlite, "snapshot_opt_in_required");
  const fs = await import("node:fs/promises");
  const config = await loadConfiguration(args, fs);
  const root = await fs.realpath(process.env.CTV_MCP_SQLITE_CAPTURE_ROOT);
  validatePermissionArguments(process.execArgv, root, {
    allowChildProcess: false,
  });
  for (const original of [config.home, config.sqliteHome])
    expect(
      !inside(root, original) &&
        !inside(original, root) &&
        !process.permission.has("fs.write", original),
      "source_write_permission",
    );
  const { withSQLiteSnapshot } =
    await import("../../../../trajectory-server/server-dist/index.js");
  await captureSQLite(config, root, fs, withSQLiteSnapshot);
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
)
  main().catch(() => {
    process.exitCode = 1;
  });

async function validateFrozenFiles(source, fs) {
  const directory = await fs.lstat(source);
  expect(
    directory.isDirectory() &&
      !directory.isSymbolicLink() &&
      (directory.mode & 0o777) === 0o500,
    "unsafe_frozen_source",
  );
  const allowed = DATABASES.flatMap((name) => [name, name + "-wal"]);
  for (const name of await fs.readdir(source)) {
    expect(allowed.includes(name), "unsafe_frozen_source");
    const file = await fs.lstat(path.join(source, name));
    expect(
      file.isFile() && !file.isSymbolicLink() && (file.mode & 0o777) === 0o400,
      "unsafe_frozen_source",
    );
  }
}
