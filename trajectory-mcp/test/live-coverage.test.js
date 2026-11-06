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
} from "./live/coverage.js";
import { handlers } from "./live/handlers.js";
import { createAnalysisBridge } from "./live/proxy.js";
import { LiveContext } from "./live/context.js";

test("small-budget handlers preserve safe busy and stale codes without leaking response secrets", async () => {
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
        catalog: async () => ({ lines: [] }),
        selectedField: async () => ({ row: {}, field: {}, table: "threads" }),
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

test("stale small-budget failures use only the existing three attempts and busy failures are not retried", async () => {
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

test("blob preview selects a nonempty value within the bounded sample while reconstruction can select empty values", async () => {
  const context = new LiveContext(
    { targets: { root: {}, subagents: [] } },
    "unused",
  );
  const rows = [
    { rowIndex: 1, fields: [{ name: "blob", type: "blob", byteLength: 0 }] },
    { rowIndex: 2, fields: [{ name: "blob", type: "blob", byteLength: 3 }] },
  ];
  context.tableRows = async () => rows;
  const state = { sqlite: [{ table: "thread_items", available: true }] };
  assert.equal((await context.selectedField(0, state, "blob")).row.rowIndex, 1);
  assert.equal(
    (await context.selectedField(0, state, "blob", { nonempty: true })).row
      .rowIndex,
    2,
  );
  rows.pop();
  await assert.rejects(
    () => context.selectedField(0, state, "blob", { nonempty: true }),
    { code: "nonempty_blob_not_observed_within_sample" },
  );
});

test("dual identity cannot pass when no source provides evidence for the configured thread ID", async () => {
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
    readRaw: async () => ({
      bytes: Buffer.from(
        JSON.stringify({
          type: "session_meta",
          payload: { id: "synthetic-session" },
        }),
      ),
    }),
  };
  await assert.rejects(
    () => handlers["identity.natural_and_opaque_reference"](ctx, 0, state),
    { code: "thread_identity_unavailable" },
  );
});

test("every original mock contract has explicit live cases and every live case has a handler", async () => {
  const source = await readFile(
    new URL("./mcp-stdio.test.js", import.meta.url),
    "utf8",
  );
  assert.deepEqual(
    originalTestTitles(source),
    ORIGINAL_TESTS,
    "Update the explicit real-coverage mapping when the original mock cases change",
  );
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
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.match(pkg.scripts.test, /node --test test\/\*\.test\.js/);
  assert.equal(pkg.scripts["test:real"], "node test/live/runner.js");
  assert.doesNotMatch(pkg.scripts.test, /test:real|test\/live\//);
});

test(
  "live entry rejects unapproved invocations before targets, SDK, Server or sources can be read",
  { skip: Number(process.versions.node.split(".")[0]) < 24 },
  () => {
    const live = fileURLToPath(new URL("./live", import.meta.url));
    const packageFile = fileURLToPath(
      new URL("../package.json", import.meta.url),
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
  "programmatic node:test shares context and emits sanitized PASS FAIL SKIP without default error output",
  { skip: Number(process.versions.node.split(".")[0]) < 24 },
  async (t) => {
    const temp = await mkdtemp(path.join(os.tmpdir(), "ctv-live-reporter-"));
    t.after(() => rm(temp, { recursive: true, force: true }));
    await writeFile(
      path.join(temp, "suite.mjs"),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('fixed-suite',async t=>{await t.test('context',()=>assert.equal(globalThis.__ctv_context,42));await t.test('skip',t=>t.skip('fixed_skip'));await t.test('failure',()=>{throw new Error('PRIVATE_ERROR_MUST_NOT_ESCAPE')})});`,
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
      ["context", "PASS"],
      ["skip", "SKIP"],
      ["failure", "FAIL"],
    ])
      assert.ok(rows.some((row) => row.name === name && row.status === status));
    assert.doesNotMatch(
      child.stdout + child.stderr,
      /PRIVATE_ERROR_MUST_NOT_ESCAPE|TAP version|\bat .*suite\.mjs/,
    );
  },
);

test("fault bridge forwards analysis only and replays genuine response bytes for bounded transport faults", async (t) => {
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
  assert.equal(
    (
      await fetch(`${bridge.url}/api/logs`, {
        method: "POST",
        body: "never forward",
      })
    ).status,
    404,
  );
  assert.equal(writes, 0);
  const url = `${bridge.url}/api/mcp/sessions`;
  const original = await (await fetch(url)).text();
  assert.equal(reads, 1);
  bridge.setMode("hold_body");
  const response = await fetch(url);
  const pending = response.text();
  await bridge.waitForActive(1);
  bridge.releaseAll();
  assert.equal(await pending, original);
  assert.equal(
    reads,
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
  assert.equal(writes, 0);
});
