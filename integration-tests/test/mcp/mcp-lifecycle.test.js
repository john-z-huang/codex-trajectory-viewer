import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const entry = fileURLToPath(
  new URL("../../../trajectory-mcp/dist/index.js", import.meta.url),
);

async function setup(t) {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "ctv-managed-integration-"),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const home = path.join(directory, "source");
  await mkdir(path.join(home, "sessions"), { recursive: true });
  const sessionId = "11111111-1111-4111-8111-111111111111";
  await writeFile(
    path.join(home, "sessions", `rollout-${sessionId}.jsonl`),
    JSON.stringify({
      type: "session_meta",
      payload: { id: sessionId, cwd: "/synthetic/project" },
    }) + "\n",
  );
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const baseUrl = `http://127.0.0.1:${socket.address().port}`;
  await new Promise((resolve) => socket.close(resolve));
  const environment = {
    ...process.env,
    CTV_MCP_SERVER_URL: baseUrl,
    CTV_MCP_MANAGE_SERVER: "1",
    CODEX_HOME: home,
    CODEX_SQLITE_HOME: home,
  };
  for (const key of [
    "NODE_OPTIONS",
    "NODE_PATH",
    "NODE_V8_COVERAGE",
    "NODE_COMPILE_CACHE",
    "NODE_REDIRECT_WARNINGS",
  ])
    delete environment[key];
  return { home, baseUrl, environment, sessionId };
}

async function isStopped(baseUrl) {
  try {
    await fetch(`${baseUrl}/api/mcp/health`, {
      signal: AbortSignal.timeout(200),
    });
    return false;
  } catch {
    return true;
  }
}

async function awaitStopped(baseUrl) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await isStopped(baseUrl)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("owned server still listening after MCP exit");
}

test("受管 SDK 按需仅启动编译后的 analysis 服务，并可停止和再次启动", async (t) => {
  const f = await setup(t);
  const connection = await managedClient(t, f);
  const { client } = connection;
  assert.equal((await client.listTools()).tools.length, 11);
  assert.equal(await isStopped(f.baseUrl), true);
  const initial = await client.callTool({
    name: "status_trajectory_server",
    arguments: {},
  });
  assert.equal(initial.structuredContent.state, "stopped");
  const listing = await client.callTool({
    name: "list_sessions",
    arguments: {},
  });
  assert.equal(listing.isError, undefined);
  assert.equal(listing.structuredContent.sessions[0].sessionId, f.sessionId);
  const health = await (await fetch(`${f.baseUrl}/api/mcp/health`)).json();
  assert.equal(health.service, "codex-trajectory-server");
  assert.equal((await fetch(`${f.baseUrl}/`)).status, 404);
  assert.equal((await fetch(`${f.baseUrl}/api/logs/health`)).status, 404);
  assert.deepEqual((await readdir(f.home)).sort(), ["sessions"]);
  const overview = await client.callTool({
    name: "get_session",
    arguments: { sessionId: f.sessionId },
  });
  assert.equal(overview.isError, undefined);
  assert.equal(
    (await client.callTool({ name: "stop_trajectory_server", arguments: {} }))
      .structuredContent.state,
    "stopped",
  );
  assert.equal(await isStopped(f.baseUrl), true);
  const restarted = await client.callTool({
    name: "get_session",
    arguments: { sessionId: f.sessionId },
  });
  assert.equal(restarted.isError, undefined);
  assert.equal(restarted.structuredContent.session.sessionId, f.sessionId);
  const nextHealth = await (await fetch(`${f.baseUrl}/api/mcp/health`)).json();
  assert.notEqual(nextHealth.instanceId, health.instanceId);
  await client.close();
  await awaitStopped(f.baseUrl);
  assert.equal(connection.stderr, "");
});

for (const shutdown of ["eof", "SIGTERM"]) {
  test(`受管 MCP 收到 ${shutdown} 后回收本次创建的监听`, async (t) => {
    const f = await setup(t);
    const connection = rawManagedClient(t, f.environment);
    const { child, exited, rpc, lines } = connection;
    await rpc(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "synthetic-eof", version: "1" },
    });
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
        "\n",
    );
    const ready = await rpc(2, "tools/call", {
      name: "start_trajectory_server",
      arguments: {},
    });
    assert.equal(ready.result.structuredContent.ownership, "owned");
    if (shutdown === "eof") child.stdin.end();
    else child.kill(shutdown);
    const [code, signal] = await Promise.race([
      exited,
      new Promise((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error("MCP shutdown deadline")),
          4000,
        );
        timer.unref();
      }),
    ]);
    assert.equal(code, 0);
    assert.equal(signal, null);
    await awaitStopped(f.baseUrl);
    assert.equal(connection.stderr, "");
    lines.close();
  });
}

async function managedClient(t, f) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: f.environment,
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => {
    stderr += chunk;
  });
  const client = new Client({ name: "synthetic-managed", version: "1" });
  t.after(() => client.close());
  await client.connect(transport);
  return {
    client,
    get stderr() {
      return stderr;
    },
  };
}

function rawManagedClient(t, environment) {
  const child = spawn(process.execPath, [entry], {
    env: environment,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    await exited;
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const lines = createInterface({ input: child.stdout });
  const responses = new Map();
  lines.on("line", (line) => {
    const value = JSON.parse(line);
    if (value.id) responses.get(value.id)?.(value);
  });
  const rpc = (id, method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("synthetic MCP RPC deadline")),
        5000,
      );
      responses.set(id, (value) => {
        clearTimeout(timer);
        responses.delete(id);
        resolve(value);
      });
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
    });
  return {
    child,
    exited,
    rpc,
    lines,
    get stderr() {
      return stderr;
    },
  };
}
