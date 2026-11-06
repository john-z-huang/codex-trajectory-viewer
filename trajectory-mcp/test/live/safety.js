import { parseArgs } from "node:util";
import path from "node:path";
import os from "node:os";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TABLES = [
  "threads",
  "thread_turns",
  "thread_items",
  "thread_goals",
];
export const DATABASES = [
  "state_5.sqlite",
  "thread_history_1.sqlite",
  "goals_1.sqlite",
];
export const TOOLS = [
  "list_sessions",
  "get_session",
  "read_rollout",
  "search_rollout",
  "read_raw_line",
  "read_sqlite",
  "search_sqlite_history",
  "read_sqlite_value",
];
const TOOL_CODES = new Set([
  "invalid_input",
  "invalid_cursor",
  "stale_revision",
  "not_found",
  "ambiguous_session",
  "source_unavailable",
  "server_unavailable",
  "timeout",
  "cancelled",
  "budget_too_small",
  "invalid_server_response",
  "zero_progress",
  "internal_error",
  "server_read_error",
  "server_timeout",
  "request_cancelled",
  "server_busy",
  "busy",
  "request_too_large",
  "query_too_large",
  "redirect_rejected",
  "invalid_server_url",
  "server_error",
]);
const CALL_STAGES = new Set([
  "tool_call",
  "initial_page",
  "search",
  "direct_read",
  "value",
  "overview",
]);

export function safeCallContext(tool, args = {}, stage = "tool_call") {
  const count = (value) => (typeof value === "string" ? value.length : 0);
  const include = Array.isArray(args?.includeTypes)
    ? args.includeTypes.length
    : 0;
  const exclude = Array.isArray(args?.excludeTypes)
    ? args.excludeTypes.length
    : 0;
  return {
    tool: TOOLS.includes(tool) ? tool : "unknown_tool",
    stage: CALL_STAGES.has(stage) ? stage : "tool_call",
    qUtf16Length: count(args?.q),
    columnNameLength: count(args?.column),
    rowRefLength: count(args?.rowRef),
    filterCount: include + exclude,
  };
}

/** Match only fixed SDK prefixes/codes; never return error text, paths or source values. */
export function classifyMcpFailure(value) {
  const texts = [];
  if (typeof value?.message === "string") texts.push(value.message);
  for (const item of Array.isArray(value?.content)
    ? value.content.slice(0, 8)
    : [])
    if (item?.type === "text" && typeof item.text === "string")
      texts.push(item.text);
  for (const text of texts) {
    let code;
    try {
      code = JSON.parse(text)?.error?.code;
    } catch {
      /* Pure SDK validation errors are text, not JSON. */
    }
    if (TOOL_CODES.has(code)) return code;
    const prefix = text.slice(0, 1024).replace(/^MCP error -?\d+: /, "");
    if (
      prefix.startsWith("Input validation error:") ||
      prefix.startsWith("Invalid arguments for tool ")
    )
      return "mcp_input_validation";
    if (
      prefix.startsWith("Output validation error:") ||
      prefix.startsWith(
        "Structured content does not match the tool's output schema:",
      ) ||
      prefix.startsWith("Failed to validate structured content:") ||
      /^Tool [^\r\n]+ has an output schema but did not return structured content/.test(
        prefix,
      )
    )
      return "mcp_output_validation";
  }
  if (TOOL_CODES.has(value?.code)) return value.code;
  if (
    Number.isInteger(value?.code) &&
    value.code >= -32768 &&
    value.code <= -32000
  )
    return "rpc_error";
  return value?.isError ? "tool_error" : "sdk_request_failed";
}

export class LocalFailure extends Error {
  constructor(code, context) {
    super(code);
    this.code = code;
    this.context = context;
  }
}
export class LocalSkip extends LocalFailure {}
export function expectBudgetFailure(value) {
  const code = classifyMcpFailure(value);
  if (code !== "budget_too_small") throw new LocalFailure(code);
}
export const expect = (condition, code) => {
  if (!condition) throw new LocalFailure(code);
};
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

export async function observeSources(fs, config) {
  // Metadata only: never open a source SHM or hash an actively written database.
  const files = DATABASES.flatMap((name) =>
    ["", "-wal", "-shm"].map((suffix) =>
      path.join(config.sqliteHome, name + suffix),
    ),
  );
  const wanted = new Set(
    [config.targets.root, ...config.targets.subagents].map((t) => t.sessionId),
  );
  const walk = async (directory) => {
    let entries;
    try {
      const info = await fs.lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) return;
      const resolved = await fs.realpath(directory);
      if (!inside(resolved, config.home)) return;
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (
        entry.isFile() &&
        [...wanted].some((id) => entry.name.endsWith(`-${id}.jsonl`))
      )
        files.push(file);
    }
  };
  for (const directory of ["sessions", "archived_sessions"])
    await walk(path.join(config.home, directory));
  const observations = new Map();
  for (const file of files) {
    try {
      const stat = await fs.lstat(file, { bigint: true });
      observations.set(
        file,
        [stat.dev, stat.ino, stat.size, stat.mtimeNs].map(String).join(":"),
      );
    } catch {
      observations.set(file, "missing");
    }
  }
  return observations;
}
