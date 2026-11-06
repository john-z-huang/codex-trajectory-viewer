import { parseArgs } from "node:util";
import path from "node:path";
import os from "node:os";
import { expect, LocalFailure } from "./diagnostics.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const inside = (candidate, root) =>
  candidate === root || candidate.startsWith(root + path.sep);

export function parseLocalArgs(argv, env = process.env) {
  if (env.CI) throw new LocalFailure("ci_not_allowed");
  let values, tokens;
  try {
    ({ values, tokens } = parseArgs({
      args: argv,
      tokens: true,
      strict: true,
      allowPositionals: false,
      options: {
        "allow-real-data": { type: "boolean" },
        "snapshot-sqlite": { type: "boolean" },
        targets: { type: "string" },
      },
    }));
    if (
      tokens.filter(
        (token) => token.kind === "option" && token.name === "targets",
      ).length > 1
    )
      throw new Error();
  } catch {
    throw new LocalFailure("invalid_arguments");
  }
  if (!values["allow-real-data"]) throw new LocalFailure("opt_in_required");
  if (!values.targets) throw new LocalFailure("targets_required");
  return {
    targets: path.resolve(values.targets),
    ...(values["snapshot-sqlite"] ? { snapshotSqlite: true } : {}),
  };
}

export function validateTargetConfig(value) {
  const record = (item) =>
    item !== null && typeof item === "object" && !Array.isArray(item);
  if (
    !record(value) ||
    Object.keys(value).some((key) => !["root", "subagents"].includes(key)) ||
    !Array.isArray(value.subagents) ||
    value.subagents.length < 1 ||
    value.subagents.length > 16
  )
    throw new LocalFailure("invalid_targets");
  const sessions = new Set(),
    threads = new Set();
  const target = (item) => {
    if (
      !record(item) ||
      Object.keys(item).some(
        (key) => !["sessionId", "threadId"].includes(key),
      ) ||
      typeof item.sessionId !== "string" ||
      typeof item.threadId !== "string" ||
      !UUID.test(item.sessionId) ||
      !UUID.test(item.threadId)
    )
      throw new LocalFailure("invalid_targets");
    const sessionId = item.sessionId.toLowerCase(),
      threadId = item.threadId.toLowerCase();
    if (sessions.has(sessionId) || threads.has(threadId))
      throw new LocalFailure("duplicate_targets");
    sessions.add(sessionId);
    threads.add(threadId);
    return { sessionId, threadId };
  };
  return { root: target(value.root), subagents: value.subagents.map(target) };
}

export function cleanEnvironment() {
  const env = { ...process.env };
  for (const key of [
    "NODE_OPTIONS",
    "NODE_TEST_CONTEXT",
    "NODE_PATH",
    "NODE_V8_COVERAGE",
    "NODE_REDIRECT_WARNINGS",
    "NODE_COMPILE_CACHE",
    "NODE_USE_ENV_PROXY",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
  ])
    delete env[key];
  env.NODE_DISABLE_COMPILE_CACHE = "1";
  env.NO_PROXY = "127.0.0.1,localhost";
  return env;
}

export function validatePermissionArguments(
  execArgv,
  base,
  { allowChildProcess = true } = {},
) {
  const expected = new Set([
    "--permission",
    "--allow-fs-read=*",
    `--allow-fs-write=${base}`,
    ...(allowChildProcess ? ["--allow-child-process"] : []),
  ]);
  expect(!/[,*?\n\r]/.test(base), "unsafe_runtime_directory");
  expect(
    execArgv.length === expected.size &&
      new Set(execArgv).size === expected.size &&
      execArgv.every((arg) => expected.has(arg)),
    "unexpected_permission_grants",
  );
}

export async function loadConfiguration(args, fs) {
  const home = await fs.realpath(
    process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"),
  );
  const sqliteHome = await fs.realpath(process.env.CODEX_SQLITE_HOME ?? home);
  const targetsPath = await fs.realpath(args.targets);
  expect(
    !inside(targetsPath, home) && !inside(targetsPath, sqliteHome),
    "targets_inside_source",
  );
  const file = await fs.open(targetsPath, "r");
  try {
    const info = await file.stat();
    expect(info.isFile() && info.size <= 16_384, "invalid_targets_file");
    let value;
    try {
      value = JSON.parse(await file.readFile("utf8"));
    } catch {
      throw new LocalFailure("invalid_targets");
    }
    return { home, sqliteHome, targets: validateTargetConfig(value) };
  } finally {
    await file.close();
  }
}
