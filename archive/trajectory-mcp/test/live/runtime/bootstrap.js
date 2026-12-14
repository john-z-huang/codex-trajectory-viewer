import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import {
  cleanEnvironment,
  expect,
  inside,
  loadConfiguration,
  parseLocalArgs,
} from "../config/index.js";
import { executeRestricted } from "./execution.js";
const entry = fileURLToPath(new URL("../runner.js", import.meta.url));

async function validateRuntimeBase(existingBase, config, fs) {
  const base = await fs.realpath(existingBase);
  const info = await fs.lstat(base);
  expect(
    info.isDirectory() &&
      !info.isSymbolicLink() &&
      (info.mode & 0o777) === 0o700 &&
      (!process.getuid || info.uid === process.getuid()),
    "unsafe_runtime_directory",
  );
  for (const source of [config.home, config.sqliteHome]) {
    expect(
      !inside(base, source) && !inside(source, base),
      "runtime_overlaps_source",
    );
  }
  return base;
}

async function createWorkspace(config, fs) {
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
  return { temp, base, runtime };
}

function waitForChild(child) {
  child.stderr.resume();
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

function captureChild(args, captureRoot) {
  return spawn(
    process.execPath,
    [
      "--permission",
      "--allow-fs-read=*",
      "--allow-fs-write=" + captureRoot,
      fileURLToPath(new URL("../sources/capture-sqlite.js", import.meta.url)),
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
}

function suiteChild(args, workspace, captureRoot) {
  return spawn(
    process.execPath,
    [
      "--permission",
      "--allow-fs-read=*",
      "--allow-fs-write=" + workspace.base,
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
        CTV_MCP_REAL_RUN_BASE: workspace.base,
        CTV_MCP_SQLITE_CAPTURE_ROOT: captureRoot ?? "",
        TMPDIR: workspace.runtime,
      },
      shell: false,
      stdio: ["ignore", "inherit", "pipe"],
    },
  );
}

async function cleanWorkspace(workspace, captureRoot, fs) {
  if (captureRoot) {
    // 捕获目录可能尚未建好或已只读；清理仍需尝试移除本次私有目录。
    await fs
      .chmod(path.join(captureRoot, "source"), 0o700)
      .catch(() => undefined);
    await fs.rm(captureRoot, { recursive: true, force: true });
  }
  await fs.rm(workspace.runtime, { recursive: true, force: true });
}

async function runRestrictedChildren(args, workspace, fs) {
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
      captureRoot = await fs.mkdtemp(
        path.join(workspace.temp, "ctv-mcp-frozen-"),
      );
      await fs.chmod(captureRoot, 0o700);
      activeChild = captureChild(args, captureRoot);
      expect(
        (await waitForChild(activeChild)) === 0,
        "snapshot_capture_failed",
      );
    }
    expect(!interrupted, "run_interrupted");
    activeChild = suiteChild(args, workspace, captureRoot);
    process.exitCode = await waitForChild(activeChild);
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    await cleanWorkspace(workspace, captureRoot, fs);
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseLocalArgs(argv);
  expect(Number(process.versions.node.split(".")[0]) >= 24, "node_24_required");
  const fs = await import("node:fs/promises");
  const config = await loadConfiguration(args, fs);
  if (process.env.CTV_MCP_REAL_RUN_BASE) {
    const base = await validateRuntimeBase(
      process.env.CTV_MCP_REAL_RUN_BASE,
      config,
      fs,
    );
    await executeRestricted(config, base, fs, args.snapshotSqlite);
    return;
  }
  const workspace = await createWorkspace(config, fs);
  await runRestrictedChildren(args, workspace, fs);
}
