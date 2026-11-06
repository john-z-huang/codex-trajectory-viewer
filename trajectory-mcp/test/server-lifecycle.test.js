import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ServerLifecycle, managedMode } from "../dist/server-lifecycle.js";
import { TrajectoryApiClient } from "../dist/api-client.js";
import { createMcpServer } from "../dist/mcp-server.js";

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function unusedUrl() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  await new Promise((resolve) => server.close(resolve));
  return url;
}

const childSource = `
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
writeFileSync(process.env.SYNTHETIC_PID_FILE,String(process.pid));
const mode=process.env.SYNTHETIC_MODE;
if(mode==="exit")process.exit(1);
if(mode==="hang"){setInterval(()=>{},1000);}else{
 const server=createServer((req,res)=>{
  if(req.url==="/api/mcp/health")res.end(JSON.stringify({service:"codex-trajectory-server",protocol:1,instanceId:mode==="wrong-identity"?"different":process.env.CTV_MCP_INSTANCE_ID}));
  else res.end(JSON.stringify({sessions:[],total:0,nextCursor:null}));
 });
 server.listen(Number(process.env.PORT),"127.0.0.1",()=>process.send({type:"ready",instanceId:process.env.CTV_MCP_INSTANCE_ID}));
 if(mode!=="ignore-term")process.on("SIGTERM",()=>server.close(()=>process.exit()));
 else process.on("SIGTERM",()=>{});
}
`;

async function fixture(t, mode = "normal", baseUrl) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ctv-lifecycle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = path.join(directory, "synthetic host.mjs");
  const pidFile = path.join(directory, "pid");
  await writeFile(entry, childSource);
  const lifecycle = new ServerLifecycle({
    baseUrl: baseUrl ?? (await unusedUrl()),
    serverEntry: entry,
    environment: { SYNTHETIC_MODE: mode, SYNTHETIC_PID_FILE: pidFile },
    startupTimeoutMs: 800,
    shutdownTimeoutMs: 100,
  });
  t.after(() => lifecycle.close());
  return {
    lifecycle,
    pid: async () => Number(await readFile(pidFile, "utf8")),
    pidFile,
  };
}

function assertReaped(pid) {
  assert.throws(
    () => process.kill(pid, 0),
    (error) => error.code === "ESRCH",
  );
}

test("managed mode keeps explicit external URLs compatible and rejects ambiguous flags", () => {
  assert.equal(managedMode({}), true);
  assert.equal(
    managedMode({ CTV_MCP_SERVER_URL: "http://127.0.0.1:1" }),
    false,
  );
  assert.equal(managedMode({ CTV_MCP_MANAGE_SERVER: "0" }), false);
  assert.equal(
    managedMode({
      CTV_MCP_MANAGE_SERVER: "1",
      CTV_MCP_SERVER_URL: "http://127.0.0.1:1",
    }),
    true,
  );
  assert.throws(
    () => managedMode({ CTV_MCP_MANAGE_SERVER: "true" }),
    (error) => error.code === "invalid_lifecycle_mode",
  );
});

test("status is lazy; concurrent starts own one child, stop reaps it, and data lazily restarts", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.lifecycle.status()).state, "stopped");
  await assert.rejects(readFile(f.pidFile), (error) => error.code === "ENOENT");
  const starts = await Promise.all([
    f.lifecycle.start(),
    f.lifecycle.start(),
    f.lifecycle.start(),
  ]);
  assert.ok(
    starts.every(
      (status) => status.state === "running" && status.ownership === "owned",
    ),
  );
  const firstPid = await f.pid();
  const firstIdentity = await (
    await fetch(new URL("/api/mcp/health", f.lifecycle.baseUrl))
  ).json();
  assert.equal((await f.lifecycle.stop()).state, "stopped");
  assertReaped(firstPid);
  const client = new TrajectoryApiClient({
    baseUrl: f.lifecycle.baseUrl.href,
    beforeRequest: (signal) => f.lifecycle.ensure(signal),
  });
  assert.equal((await client.listSessions({ maxBytes: 2048 })).total, 0);
  const nextIdentity = await (
    await fetch(new URL("/api/mcp/health", f.lifecycle.baseUrl))
  ).json();
  assert.notEqual(nextIdentity.instanceId, firstIdentity.instanceId);
  const nextPid = await f.pid();
  await f.lifecycle.close();
  assertReaped(nextPid);
  await assert.rejects(
    f.lifecycle.start(),
    (error) => error.code === "server_lifecycle_closed",
  );
});

test("compatible external server is reused and never stopped, even without a compiled child", async (t) => {
  const external = await listen(t, (_request, response) =>
    response.end(
      JSON.stringify({ service: "codex-trajectory-server", protocol: 1 }),
    ),
  );
  const lifecycle = new ServerLifecycle({
    baseUrl: external.url,
    serverEntry: "/synthetic/missing-entry.js",
  });
  assert.equal((await lifecycle.start()).ownership, "external");
  assert.equal((await lifecycle.stop()).ownership, "external");
  await lifecycle.close();
  assert.equal(external.server.listening, true);
});

test("two independent managers racing for one port converge on one owned listener", async (t) => {
  const first = await fixture(t);
  const second = await fixture(t, "normal", first.lifecycle.baseUrl.href);
  const statuses = await Promise.all([
    first.lifecycle.start(),
    second.lifecycle.start(),
  ]);
  assert.deepEqual(statuses.map((status) => status.ownership).sort(), [
    "external",
    "owned",
  ]);
  const owner = statuses[0].ownership === "owned" ? first : second;
  const other = owner === first ? second : first;
  assert.equal((await other.lifecycle.stop()).ownership, "external");
  assert.equal((await owner.lifecycle.status()).ownership, "owned");
  await other.lifecycle.close();
  const failedPid = await other.pid();
  assertReaped(failedPid);
  await owner.lifecycle.stop();
  assertReaped(await owner.pid());
});

test("occupied incompatible HTTP services are neither replaced nor stopped", async (t) => {
  for (const [status, body] of [
    [404, "missing"],
    [302, "redirect"],
    [200, "not-json"],
    [200, '{"service":"other","protocol":1}'],
    [200, "x".repeat(2049)],
  ]) {
    const external = await listen(t, (_request, response) =>
      response.writeHead(status).end(body),
    );
    const lifecycle = new ServerLifecycle({
      baseUrl: external.url,
      serverEntry: "/synthetic/missing-entry.js",
    });
    await assert.rejects(
      lifecycle.start(),
      (error) => error.code === "server_identity_mismatch",
    );
    await lifecycle.close();
    assert.equal(external.server.listening, true);
  }
});

test("trickling occupied service is bounded by a wall-clock probe deadline", async (t) => {
  const external = await listen(t, (_request, response) => {
    response.writeHead(200);
    response.write("{");
    const interval = setInterval(() => response.write(" "), 20);
    response.on("close", () => clearInterval(interval));
  });
  const lifecycle = new ServerLifecycle({ baseUrl: external.url });
  const began = Date.now();
  await assert.rejects(
    lifecycle.start(),
    (error) => error.code === "server_health_timeout",
  );
  await lifecycle.close();
  assert.ok(Date.now() - began < 2000);
  assert.equal(external.server.listening, true);
});

test("missing build and failed, timed out or wrong-identity children fail and are reaped", async (t) => {
  const missing = new ServerLifecycle({
    baseUrl: await unusedUrl(),
    serverEntry: "/synthetic/missing-entry.js",
  });
  await assert.rejects(
    missing.start(),
    (error) => error.code === "server_build_missing",
  );
  await missing.close();
  for (const [mode, code] of [
    ["exit", "server_start_failed"],
    ["hang", "server_start_timeout"],
    ["wrong-identity", "server_identity_mismatch"],
  ]) {
    const f = await fixture(t, mode);
    await assert.rejects(f.lifecycle.start(), (error) => error.code === code);
    assertReaped(await f.pid());
    assert.equal((await f.lifecycle.status()).state, "stopped");
  }
});

test("owned child ignoring SIGTERM is killed; cancellation never sends the data HTTP request", async (t) => {
  const f = await fixture(t, "ignore-term");
  await f.lifecycle.start();
  const pid = await f.pid();
  await f.lifecycle.stop();
  assertReaped(pid);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    f.lifecycle.ensure(controller.signal),
    (error) => error.code === "cancelled",
  );
  let requests = 0;
  const duringPrepare = new AbortController();
  const client = new TrajectoryApiClient({
    baseUrl: f.lifecycle.baseUrl.href,
    beforeRequest: async () => {
      duringPrepare.abort();
    },
    fetcher: async () => {
      requests++;
      throw new Error("must not call");
    },
  });
  await assert.rejects(
    client.listSessions({ maxBytes: 2048 }, duringPrepare.signal),
  );
  assert.equal(requests, 0);
});

test("managed SDK tools have validated schemas and lifecycle annotations; status does not start", async (t) => {
  const f = await fixture(t);
  const api = new TrajectoryApiClient({
    baseUrl: f.lifecycle.baseUrl.href,
    beforeRequest: (signal) => f.lifecycle.ensure(signal),
  });
  const server = createMcpServer(api, f.lifecycle);
  const client = new Client({ name: "synthetic-lifecycle", version: "1" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 11);
  for (const name of [
    "start_trajectory_server",
    "status_trajectory_server",
    "stop_trajectory_server",
  ]) {
    const tool = tools.find((tool) => tool.name === name);
    assert.equal(
      tool.annotations.readOnlyHint,
      name === "status_trajectory_server",
    );
    assert.ok(tool.outputSchema);
  }
  const stopped = await client.callTool({
    name: "status_trajectory_server",
    arguments: {},
  });
  assert.equal(stopped.structuredContent.state, "stopped");
  const invalid = await client.callTool({
    name: "start_trajectory_server",
    arguments: { path: "/untrusted" },
  });
  assert.equal(invalid.isError, true);
  await assert.rejects(readFile(f.pidFile), (error) => error.code === "ENOENT");
  assert.equal(
    (await client.callTool({ name: "list_sessions", arguments: {} }))
      .structuredContent.total,
    0,
  );
  assert.equal(
    (await client.callTool({ name: "status_trajectory_server", arguments: {} }))
      .structuredContent.ownership,
    "owned",
  );
  assert.equal(
    (await client.callTool({ name: "stop_trajectory_server", arguments: {} }))
      .structuredContent.state,
    "stopped",
  );
});
