import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  expectedCoverage,
  LIVE_CASES,
  ORIGINAL_TESTS,
  originalTestTitles,
} from "../cases/index.js";
import { handlers } from "../cases/index.js";
import { createAnalysisBridge } from "../runtime/index.js";
import { LiveContext } from "../runtime/index.js";
import {
  MOCK_CONTRACT_TESTS,
  MOCK_TEST_FILES,
} from "../../trajectory/fixtures/mock-contracts.js";

test("小预算处理器保留安全的 busy 与 stale 错误码，且不泄露响应秘密", async () => {
  const secret = "PRIVATE_SYNTHETIC_CONTENT_/secret/path";
  for (const name of [
    "sqlite.split_fields_merge",
    "budget.raw_forward_progress",
    "budget.sqlite_forward_progress",
    "budget.blob_preview_canonical",
  ]) {
    for (const [code, expected] of [
      ["busy", "busy"],
      ["stale_revision", "stale_revision"],
      [secret, "tool_error"],
    ]) {
      const ctx = {
        sqlArgs: () => ({}),
        jsonArgs: () => ({}),
        records: {
          catalog: async () => ({ lines: [] }),
          selectedField: async () => ({ row: {}, field: {}, table: "threads" }),
        },
        rawCall: async () => ({
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: { code, message: secret, details: secret },
              }),
            },
          ],
        }),
      };
      await assert.rejects(
        () => handlers[name](ctx, 0, {}),
        (error) => {
          assert.equal(error.code, expected);
          assert.equal(error.message, expected);
          assert.equal(JSON.stringify(error).includes(secret), false);
          assert.equal(String(error.stack).includes(secret), false);
          return true;
        },
      );
    }
  }
});

test("stale 小预算错误仅重试既有三次，busy 错误不重试", async () => {
  for (const [code, attempts] of [
    ["stale_revision", 3],
    ["busy", 1],
  ]) {
    const ctx = new LiveContext(
      { targets: { root: {}, subagents: [] } },
      "unused",
    );
    let calls = 0;
    let refreshes = 0;
    ctx.state = async (_index, refresh) => {
      if (refresh) refreshes++;
      return {};
    };
    ctx.sqlArgs = () => ({});
    ctx.rawCall = async () => {
      calls++;
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify({ error: { code } }) }],
      };
    };
    await assert.rejects(
      () =>
        ctx.withState(0, (state) =>
          handlers["sqlite.split_fields_merge"](ctx, 0, state),
        ),
      { code },
    );
    assert.equal(calls, attempts);
    assert.equal(refreshes, attempts - 1);
  }
});

test("BLOB 预览在有界样本中选择非空值，完整重建仍可选择空值", async () => {
  const context = new LiveContext(
    { targets: { root: {}, subagents: [] } },
    "unused",
  );
  const rows = [
    { rowIndex: 1, fields: [{ name: "blob", type: "blob", byteLength: 0 }] },
    { rowIndex: 2, fields: [{ name: "blob", type: "blob", byteLength: 3 }] },
  ];
  context.records.tableRows = async () => rows;
  const state = { sqlite: [{ table: "thread_items", available: true }] };
  assert.equal(
    (await context.records.selectedField(0, state, { type: "blob" })).row
      .rowIndex,
    1,
  );
  assert.equal(
    (
      await context.records.selectedField(0, state, {
        type: "blob",
        ...{ nonempty: true },
      })
    ).row.rowIndex,
    2,
  );
  rows.pop();
  await assert.rejects(
    () =>
      context.records.selectedField(0, state, {
        type: "blob",
        ...{ nonempty: true },
      }),
    { code: "nonempty_blob_not_observed_within_sample" },
  );
});

test("没有来源能证明配置的 thread ID 时，双重身份校验不得通过", async () => {
  const state = {
    session: { sessionId: "synthetic-session", sessionRef: "synthetic-ref" },
    sqlite: [],
  };
  const ctx = {
    targets: [
      { sessionId: "synthetic-session", threadId: "unverified-thread" },
    ],
    call: async (name) =>
      name === "get_session" ? state : { sessions: [state.session] },
    records: {
      readRaw: async () => ({
        bytes: Buffer.from(
          JSON.stringify({
            type: "session_meta",
            payload: { id: "synthetic-session" },
          }),
        ),
      }),
    },
  };
  await assert.rejects(
    () => handlers["identity.natural_and_opaque_reference"](ctx, 0, state),
    { code: "thread_identity_unavailable" },
  );
});

test("原九项契约均保留明确且独立的合成测试", async () => {
  const sources = await Promise.all(
    MOCK_TEST_FILES.map((file) =>
      readFile(new URL("../../trajectory/" + file, import.meta.url), "utf8"),
    ),
  );
  const titles = sources.flatMap(originalTestTitles);
  const mapped = MOCK_CONTRACT_TESTS.flatMap((entry) => entry.tests);
  assert.equal(ORIGINAL_TESTS.length, 9);
  assert.deepEqual(
    MOCK_CONTRACT_TESTS.map((entry) => entry.original),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.ok(MOCK_CONTRACT_TESTS.every((entry) => entry.tests.length > 0));
  assert.equal(new Set(mapped).size, mapped.length);
  assert.deepEqual(titles.sort(), mapped.sort());
});

test("每个真实来源回归用例都有处理器，且可追溯到原契约", () => {
  assert.equal(
    new Set(LIVE_CASES.map((entry) => entry.id)).size,
    LIVE_CASES.length,
  );
  assert.deepEqual(
    Object.keys(handlers).sort(),
    LIVE_CASES.map((entry) => entry.id).sort(),
  );
  for (let original = 0; original < ORIGINAL_TESTS.length; original++)
    assert.ok(LIVE_CASES.some((entry) => entry.original === original));
  for (const entry of LIVE_CASES) {
    assert.match(entry.id, /^[a-z][a-z0-9_.]+$/);
    assert.ok(["global", "target"].includes(entry.scope));
    assert.ok(
      ["real_backend", "fault_injection", "local_validation"].includes(
        entry.mode,
      ),
    );
  }
  const expected = expectedCoverage(3);
  assert.ok(expected.some((entry) => entry.target === "root"));
  assert.ok(expected.some((entry) => entry.target === "subagent-2"));
  assert.equal(
    expected.length,
    LIVE_CASES.filter((entry) => entry.scope === "global").length +
      3 * LIVE_CASES.filter((entry) => entry.scope === "target").length,
  );
});

test("真实来源运行入口保持独立，不混入默认合成测试", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("../../../package.json", import.meta.url), "utf8"),
  );
  assert.equal(
    pkg.scripts.test,
    "npm run build && node --test test/trajectory/*.test.js test/lifecycle/*.test.js test/live/guards/*.test.js",
  );
  assert.equal(pkg.scripts["test:real"], "node test/live/runner.js");
  assert.doesNotMatch(
    pkg.scripts.test,
    /test:real|test\/live\/(runner|runtime|cases|sources)/,
  );
});

test(
  "未授权调用在读取目标、SDK、Server 或来源前即被真实来源入口拒绝",
  { skip: Number(process.versions.node.split(".")[0]) < 24 },
  () => {
    const live = fileURLToPath(new URL("..", import.meta.url));
    const packageFile = fileURLToPath(
      new URL("../../../package.json", import.meta.url),
    );
    const cases = [
      { args: [], code: "opt_in_required" },
      { args: ["--allow-real-data"], code: "targets_required" },
      {
        args: [
          "--allow-real-data",
          "--targets",
          "/private/tmp/real-regression-forbidden-targets.json",
        ],
        code: "ci_not_allowed",
        ci: "true",
      },
    ];
    for (const entry of cases) {
      const child = spawnSync(
        process.execPath,
        [
          "--permission",
          `--allow-fs-read=${live}`,
          `--allow-fs-read=${packageFile}`,
          path.join(live, "runner.js"),
          ...entry.args,
        ],
        {
          encoding: "utf8",
          timeout: 10000,
          env: {
            PATH: process.env.PATH,
            NODE_OPTIONS: "",
            NODE_NO_WARNINGS: "1",
            CI: entry.ci ?? "",
            CODEX_HOME: "/private/tmp/forbidden-real-regression-source",
          },
        },
      );
      assert.equal(child.error, undefined);
      assert.equal(child.status, 1);
      assert.equal(child.stderr, "");
      assert.deepEqual(JSON.parse(child.stdout), {
        status: "FAIL",
        code: entry.code,
      });
    }
  },
);

test(
  "编程式 node:test 共享上下文，仅输出脱敏 PASS、FAIL、SKIP，不泄露默认错误报告",
  { skip: Number(process.versions.node.split(".")[0]) < 24 },
  async (t) => {
    const temp = await mkdtemp(path.join(os.tmpdir(), "ctv-live-reporter-"));
    t.after(() => rm(temp, { recursive: true, force: true }));
    await writeFile(
      path.join(temp, "suite.mjs"),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('共享上下文并仅输出安全状态的合成套件',async t=>{await t.test('子测试可读取共享上下文',()=>assert.equal(globalThis.__ctv_context,42));await t.test('显式跳过的子测试报告 SKIP',t=>t.skip('fixed_skip'));await t.test('抛出异常的子测试仅报告 FAIL',()=>{throw new Error('PRIVATE_ERROR_MUST_NOT_ESCAPE')})});`,
    );
    await writeFile(
      path.join(temp, "runner.mjs"),
      `import {run} from 'node:test';\nglobalThis.__ctv_context=42;const rows=[];for await(const event of run({files:[new URL('./suite.mjs',import.meta.url).pathname],isolation:'none',concurrency:false})){if(['test:pass','test:fail'].includes(event.type))rows.push({name:event.data.name,status:event.data.skip?'SKIP':event.type==='test:fail'?'FAIL':'PASS'});}console.log(JSON.stringify(rows));process.exitCode=rows.some(row=>row.status==='FAIL')?1:0;`,
    );
    const env = { ...process.env, NODE_OPTIONS: "", NODE_NO_WARNINGS: "1" };
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(
      process.execPath,
      [
        "--permission",
        "--allow-fs-read=*",
        `--allow-fs-write=${temp}`,
        "--allow-child-process",
        path.join(temp, "runner.mjs"),
      ],
      { env, encoding: "utf8", timeout: 10000 },
    );
    assert.equal(child.status, 1);
    const rows = JSON.parse(child.stdout);
    for (const [name, status] of [
      ["子测试可读取共享上下文", "PASS"],
      ["显式跳过的子测试报告 SKIP", "SKIP"],
      ["抛出异常的子测试仅报告 FAIL", "FAIL"],
    ])
      assert.ok(rows.some((row) => row.name === name && row.status === status));
    assert.doesNotMatch(
      child.stdout + child.stderr,
      /PRIVATE_ERROR_MUST_NOT_ESCAPE|TAP version|\bat .*suite\.mjs/,
    );
  },
);

test("故障桥仅转发 analysis 路由，且以原始响应字节注入有界传输故障", async (t) => {
  const fixture = await bridgeFixture(t);
  const { bridge } = fixture;
  assert.equal(
    (
      await fetch(`${bridge.url}/api/logs`, {
        method: "POST",
        body: "never forward",
      })
    ).status,
    404,
  );
  assert.equal(fixture.writes, 0);
  const url = `${bridge.url}/api/mcp/sessions`;
  const original = await (await fetch(url)).text();
  assert.equal(fixture.reads, 1);
  bridge.setMode("hold_body");
  const response = await fetch(url);
  const pending = response.text();
  await bridge.waitForActive(1);
  bridge.releaseAll();
  assert.equal(await pending, original);
  assert.equal(
    fixture.reads,
    1,
    "Fault replay uses the preceding genuine response, not a fabricated record",
  );
  bridge.setMode("strip_filters");
  const stripped = await (await fetch(url)).json();
  assert.equal(stripped.marker, "synthetic-backend-response");
  assert.equal(stripped.filters, undefined);
  assert.equal(stripped.scan, undefined);
  bridge.setMode("redirect");
  assert.equal((await fetch(url, { redirect: "manual" })).status, 302);
  assert.equal(fixture.writes, 0);
});

async function bridgeFixture(t) {
  let writes = 0,
    reads = 0;
  const backend = createServer((request, response) => {
    if (request.url.startsWith("/api/logs")) writes += 1;
    else reads += 1;
    response.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        marker: "synthetic-backend-response",
        filters: { includeTypes: [] },
        scan: {},
      }),
    );
  });
  await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const bridge = await createAnalysisBridge(
    `http://127.0.0.1:${backend.address().port}`,
  );
  t.after(async () => {
    await bridge.close();
    backend.closeAllConnections();
    await new Promise((resolve) => backend.close(resolve));
  });
  return {
    bridge,
    get writes() {
      return writes;
    },
    get reads() {
      return reads;
    },
  };
}
