/**
 * 使用隔离合成数据验证MCP 专用宿主的健康探测与路由隔离。
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAppServer } from "../../server-dist/index.js";

/**
 * 健康探测不读来源，MCP 专用宿主不开放 Web 或日志路由。
 */
test("健康探测不读来源，MCP 专用宿主不开放 Web 或日志路由", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ctv-host-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const server = createAppServer({
    home: path.join(directory, "absent-source"),
    sqliteHome: path.join(directory, "absent-sqlite"),
    mcpOnly: true,
    mcpInstanceId: "synthetic-instance",
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const health = await fetch(`${baseUrl}/api/mcp/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), {
    service: "codex-trajectory-server",
    protocol: 1,
    instanceId: "synthetic-instance",
  });
  for (const [route, method] of [
    ["/", "GET"],
    ["/index.html", "GET"],
    ["/api/sessions", "GET"],
    ["/api/logs/health", "GET"],
    ["/api/logs", "POST"],
  ]) {
    assert.equal((await fetch(`${baseUrl}${route}`, { method })).status, 404);
  }
  assert.equal(
    (await fetch(`${baseUrl}/api/mcp/health`, { method: "DELETE" })).status,
    405,
  );
  assert.deepEqual(await readdir(directory), []);
});
