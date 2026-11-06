import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseLocalArgs,
  validatePermissionArguments,
} from "../../manual/mcp-local.js";

const integrationRoot = fileURLToPath(new URL("../../", import.meta.url));
const manualDirectory = path.join(integrationRoot, "manual");
const liveDirectory = path.resolve(
  integrationRoot,
  "../trajectory-mcp/test/live",
);
const entry = path.join(manualDirectory, "mcp-local.js");
const forbiddenHome = "/private/tmp/ctv-live-guard-do-not-read-source";
const forbiddenTargets = "/private/tmp/ctv-live-guard-do-not-read-targets.json";
const hasCode = (code) => (error) => {
  assert.equal(error.code, code);
  return true;
};

test("捕获权限不含子进程能力，快照模式仍要求显式目标", () => {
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

test("本机 MCP 仅获自有运行目录权限，并拒绝隐藏或额外能力", () => {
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
});

test("运行目录名称拒绝权限模式中的元字符", () => {
  const base = "/private/tmp/ctv-permission-guard-runtime";
  const allowed = [
    "--permission",
    "--allow-fs-read=*",
    "--allow-fs-write=" + base,
    "--allow-child-process",
  ];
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

test("本机 MCP 参数要求显式授权和目标，且在读取来源前拒绝 CI", () => {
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

test(
  "未授权本机 MCP 调用在禁止读取目标、来源、SDK 和 Server 的权限下仍被拒绝",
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
      const child = runDeniedCli(args, ci);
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

function runDeniedCli(args, ci) {
  return spawnSync(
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
}
