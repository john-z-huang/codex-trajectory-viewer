import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyMcpFailure,
  parseLocalArgs,
  safeCallContext,
  validatePermissionArguments,
  validateTargetConfig,
} from "../manual/mcp-local.js";

const integrationRoot = fileURLToPath(new URL("../", import.meta.url));
const manualDirectory = path.join(integrationRoot, "manual");
const liveDirectory = path.resolve(
  integrationRoot,
  "../trajectory-mcp/test/live",
);
const entry = path.join(manualDirectory, "mcp-local.js");
const forbiddenHome = "/private/tmp/ctv-live-guard-do-not-read-source";
const forbiddenTargets = "/private/tmp/ctv-live-guard-do-not-read-targets.json";
const syntheticId = (index) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const identity = (index) => ({
  sessionId: syntheticId(index),
  threadId: syntheticId(index),
});
const validTargets = () => ({
  root: identity(1),
  subagents: [identity(2)],
});

const hasCode = (code) => (error) => {
  assert.equal(error.code, code);
  return true;
};

test("capture permissions exclude child process capability and snapshot mode still requires explicit targets", () => {
  const base = "/private/tmp/synthetic-capture";
  const args = [
    "--permission",
    "--allow-fs-read=*",
    `--allow-fs-write=${base}`,
  ];
  validatePermissionArguments(args, base, { allowChildProcess: false });
  assert.throws(
    () =>
      validatePermissionArguments([...args, "--allow-child-process"], base, {
        allowChildProcess: false,
      }),
    hasCode("unexpected_permission_grants"),
  );
  assert.throws(
    () => parseLocalArgs(["--snapshot-sqlite"], {}),
    hasCode("opt_in_required"),
  );
  assert.throws(
    () => parseLocalArgs(["--allow-real-data", "--snapshot-sqlite"], {}),
    hasCode("targets_required"),
  );
  assert.equal(
    parseLocalArgs(
      ["--allow-real-data", "--snapshot-sqlite", "--targets", forbiddenTargets],
      {},
    ).snapshotSqlite,
    true,
  );
});

test("local MCP diagnostics classify SDK and application errors without exposing error text or source values", () => {
  const secret = "PRIVATE_SOURCE_VALUE_AND_PATH_/synthetic/secret.jsonl";
  const textError = (text) => ({
    isError: true,
    content: [{ type: "text", text }],
  });
  const cases = [
    [
      textError(
        `Input validation error: Invalid arguments for tool read_sqlite: ${secret}`,
      ),
      "mcp_input_validation",
    ],
    [
      textError(`MCP error -32602: Input validation error: ${secret}`),
      "mcp_input_validation",
    ],
    [textError(`Invalid arguments for tool ${secret}`), "mcp_input_validation"],
    [
      textError(
        `Output validation error: Invalid structured content for tool read_sqlite: ${secret}`,
      ),
      "mcp_output_validation",
    ],
    [
      new Error(
        `Structured content does not match the tool's output schema: ${secret}`,
      ),
      "mcp_output_validation",
    ],
    [
      new Error(`Failed to validate structured content: ${secret}`),
      "mcp_output_validation",
    ],
    [
      new Error(
        `Tool ${secret} has an output schema but did not return structured content`,
      ),
      "mcp_output_validation",
    ],
    [
      textError(
        JSON.stringify({
          error: { code: secret, message: secret, details: secret },
        }),
      ),
      "tool_error",
    ],
    [textError(secret), "tool_error"],
    [{ code: -32602, message: secret, data: secret }, "rpc_error"],
    [{ code: secret, message: secret, stack: secret }, "sdk_request_failed"],
    [{ code: "-32602", message: secret }, "sdk_request_failed"],
    [null, "sdk_request_failed"],
  ];
  for (const code of [
    "stale_revision",
    "invalid_cursor",
    "internal_error",
    "busy",
    "request_too_large",
    "query_too_large",
    "redirect_rejected",
    "server_read_error",
  ]) {
    cases.push([
      textError(
        JSON.stringify({
          error: { code, message: secret, details: { secret } },
        }),
      ),
      code,
    ]);
    cases.push([{ code, message: secret, stack: secret }, code]);
  }
  for (const [failure, expected] of cases) {
    const actual = classifyMcpFailure(failure);
    assert.equal(actual, expected);
    assert.equal(JSON.stringify({ code: actual }).includes(secret), false);
  }
});

test("local MCP diagnostic context returns only allowlisted labels and lengths", () => {
  const secret = "PRIVATE_SOURCE_VALUE_AND_PATH_/synthetic/secret.jsonl";
  const q = `${secret}😀`;
  const context = safeCallContext(
    "search_sqlite_history",
    {
      q,
      column: secret,
      rowRef: secret,
      sessionRef: secret,
      revision: secret,
      table: secret,
      includeTypes: [secret, secret],
      excludeTypes: [secret],
    },
    "search",
  );
  assert.deepEqual(context, {
    tool: "search_sqlite_history",
    stage: "search",
    qUtf16Length: q.length,
    columnNameLength: secret.length,
    rowRefLength: secret.length,
    filterCount: 3,
  });
  assert.equal(JSON.stringify(context).includes(secret), false);
  assert.deepEqual(safeCallContext(secret, null, secret), {
    tool: "unknown_tool",
    stage: "tool_call",
    qUtf16Length: 0,
    columnNameLength: 0,
    rowRefLength: 0,
    filterCount: 0,
  });
  assert.deepEqual(
    safeCallContext(
      "read_sqlite_value",
      {
        q: { private: secret },
        column: 42,
        rowRef: [secret],
        includeTypes: secret,
        excludeTypes: null,
      },
      "value",
    ),
    {
      tool: "read_sqlite_value",
      stage: "value",
      qUtf16Length: 0,
      columnNameLength: 0,
      rowRefLength: 0,
      filterCount: 0,
    },
  );
});

test("local MCP permission grants permit only the owned runtime directory and reject hidden or extra capabilities", () => {
  const base = "/private/tmp/ctv-permission-guard-runtime";
  const allowed = [
    "--permission",
    "--allow-fs-read=*",
    `--allow-fs-write=${base}`,
    "--allow-child-process",
  ];
  assert.doesNotThrow(() => validatePermissionArguments(allowed, base));
  assert.doesNotThrow(() =>
    validatePermissionArguments([...allowed].reverse(), base),
  );
  const invalid = [
    [],
    allowed.filter((arg) => !arg.startsWith("--allow-fs-write=")),
    allowed.filter((arg) => arg !== "--permission"),
    [
      ...allowed,
      "--allow-fs-write=/private/tmp/ctv-synthetic-source/protected.jsonl",
    ],
    [...allowed, "--allow-fs-write=*"],
    [...allowed, `--allow-fs-write=${base}`],
    allowed.map((arg) =>
      arg.startsWith("--allow-fs-write=") ? "--allow-fs-write=*" : arg,
    ),
    allowed.map((arg) =>
      arg.startsWith("--allow-fs-write=")
        ? `--allow-fs-write=${base}/nested`
        : arg,
    ),
    allowed.map((arg) =>
      arg.startsWith("--allow-fs-write=")
        ? "--allow-fs-write=/private/tmp"
        : arg,
    ),
    [...allowed, "--allow-addons"],
    [...allowed, "--require=/private/tmp/private-preload.cjs"],
  ];
  for (const argv of invalid) {
    assert.throws(
      () => validatePermissionArguments(argv, base),
      hasCode("unexpected_permission_grants"),
    );
  }
  for (const suffix of [",other", "*", "?", "\n", "\r"]) {
    const unsafeBase = base + suffix;
    assert.throws(
      () =>
        validatePermissionArguments(
          allowed.map((arg) =>
            arg.startsWith("--allow-fs-write=")
              ? `--allow-fs-write=${unsafeBase}`
              : arg,
          ),
          unsafeBase,
        ),
      hasCode("unsafe_runtime_directory"),
    );
  }
});

test("local MCP arguments require explicit opt-in and targets and reject CI before any source access", () => {
  assert.throws(() => parseLocalArgs([], {}), hasCode("opt_in_required"));
  assert.throws(
    () => parseLocalArgs(["--targets", forbiddenTargets], {}),
    hasCode("opt_in_required"),
  );
  assert.throws(
    () => parseLocalArgs(["--allow-real-data"], {}),
    hasCode("targets_required"),
  );
  for (const ci of ["1", "true", "false", "0"]) {
    assert.throws(
      () =>
        parseLocalArgs(["--allow-real-data", "--targets", forbiddenTargets], {
          CI: ci,
        }),
      hasCode("ci_not_allowed"),
    );
  }
  for (const suffix of [
    ["--unknown", "private-value-must-not-appear"],
    ["unexpected-positional-value"],
    ["--targets", "/private/tmp/second-targets.json"],
  ]) {
    assert.throws(
      () =>
        parseLocalArgs(
          ["--allow-real-data", "--targets", forbiddenTargets, ...suffix],
          {},
        ),
      hasCode("invalid_arguments"),
    );
  }
  assert.doesNotThrow(() =>
    parseLocalArgs(["--allow-real-data", "--targets", forbiddenTargets], {
      CI: "",
    }),
  );
});

test("local MCP targets require explicit unique root and subagent UUID identities", () => {
  assert.doesNotThrow(() => validateTargetConfig(validTargets()));
  assert.doesNotThrow(() =>
    validateTargetConfig({
      root: identity(1),
      subagents: Array.from({ length: 16 }, (_, index) => identity(index + 2)),
    }),
  );
  const cases = [
    null,
    [],
    {},
    { root: identity(1) },
    { subagents: [identity(2)] },
    { ...validTargets(), extra: "private-value-must-not-appear" },
    { root: { ...identity(1), extra: true }, subagents: [identity(2)] },
    { root: identity(1), subagents: [{ ...identity(2), extra: true }] },
    { root: identity(1), subagents: [] },
    { root: identity(1), subagents: {} },
    { root: identity(1), subagents: [null] },
    {
      root: identity(1),
      subagents: Array.from({ length: 17 }, (_, i) => identity(i + 2)),
    },
    { root: { sessionId: syntheticId(1) }, subagents: [identity(2)] },
    { root: identity(1), subagents: [{ threadId: syntheticId(2) }] },
    {
      root: { ...identity(1), sessionId: "private-value-must-not-appear" },
      subagents: [identity(2)],
    },
    { root: identity(1), subagents: [{ ...identity(2), threadId: 123 }] },
    { root: identity(1), subagents: [identity(1)] },
    { root: identity(1), subagents: [identity(2), identity(2)] },
    {
      root: identity(1),
      subagents: [{ ...identity(2), sessionId: syntheticId(1) }],
    },
    {
      root: identity(1),
      subagents: [{ ...identity(2), threadId: syntheticId(1) }],
    },
    {
      root: identity(1),
      subagents: [
        identity(2),
        { sessionId: syntheticId(3), threadId: syntheticId(2) },
      ],
    },
    {
      root: identity(1),
      subagents: [
        identity(2),
        { sessionId: syntheticId(2), threadId: syntheticId(3) },
      ],
    },
  ];
  const codes = new Set();
  for (const value of cases) {
    assert.throws(
      () => validateTargetConfig(value),
      (error) => {
        assert.ok(
          ["invalid_targets", "duplicate_targets"].includes(error.code),
        );
        assert.doesNotMatch(
          String(error.message),
          /private-value-must-not-appear/,
        );
        codes.add(error.code);
        return true;
      },
    );
  }
  assert.deepEqual([...codes].sort(), ["duplicate_targets", "invalid_targets"]);
});

test(
  "local MCP CLI rejects unapproved invocations under permissions that deny targets, sources, SDK and Server reads",
  { skip: Number(process.versions.node.split(".")[0]) < 24 },
  () => {
    const cases = [
      { args: [], code: "opt_in_required" },
      { args: ["--targets", forbiddenTargets], code: "opt_in_required" },
      { args: ["--allow-real-data"], code: "targets_required" },
      {
        args: ["--allow-real-data", "--targets", forbiddenTargets],
        code: "ci_not_allowed",
        ci: "1",
      },
      {
        args: ["--allow-real-data", "--targets", forbiddenTargets, "--unknown"],
        code: "invalid_arguments",
      },
    ];
    for (const { args, code, ci } of cases) {
      const child = spawnSync(
        process.execPath,
        [
          "--permission",
          `--allow-fs-read=${manualDirectory}`,
          `--allow-fs-read=${liveDirectory}`,
          `--allow-fs-read=${path.resolve(integrationRoot, "../trajectory-mcp/package.json")}`,
          `--allow-fs-read=${path.join(integrationRoot, "package.json")}`,
          entry,
          ...args,
        ],
        {
          encoding: "utf8",
          timeout: 10000,
          env: {
            PATH: process.env.PATH,
            NODE_OPTIONS: "",
            NODE_NO_WARNINGS: "1",
            CI: ci ?? "",
            CODEX_HOME: forbiddenHome,
            CODEX_SQLITE_HOME: forbiddenHome,
          },
        },
      );
      assert.equal(child.error, undefined);
      assert.equal(child.signal, null);
      assert.notEqual(child.status, 0);
      assert.equal(child.stderr, "");
      const output = `${child.stdout}${child.stderr}`.trim();
      assert.match(output, new RegExp(code));
      assert.doesNotMatch(
        output,
        /ERR_ACCESS_DENIED|do-not-read|private-value|\.sqlite|\bat .*\(/,
      );
      assert.deepEqual(JSON.parse(output), { status: "FAIL", code });
    }
  },
);
