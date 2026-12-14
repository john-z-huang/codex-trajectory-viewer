import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("the Web proxy uses the configured API port and preserves the browser Host and Origin", async () => {
  const received = [];
  const api = http.createServer((request, response) => {
    received.push({
      url: request.url,
      host: request.headers.host,
      origin: request.headers.origin,
    });
    request.resume();
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end('{"synthetic":true}');
  });
  let vite;
  const previousPort = process.env.PORT;
  try {
    await new Promise((resolve, reject) => {
      api.once("error", reject);
      api.listen(0, "127.0.0.1", resolve);
    });
    const apiPort = api.address().port;
    process.env.PORT = String(apiPort);
    const configUrl = new URL("../../vite.config.js", import.meta.url);
    configUrl.searchParams.set("synthetic-test", randomUUID());
    const config = (await import(configUrl.href)).default;
    assert.equal(
      config.server.proxy["/api"].target,
      `http://127.0.0.1:${apiPort}`,
    );
    vite = await createServer({
      ...config,
      root: fileURLToPath(new URL("../../", import.meta.url)),
      configFile: false,
      logLevel: "silent",
      server: { ...config.server, port: 0, strictPort: true, hmr: false },
    });
    await vite.listen();
    const webOrigin = `http://127.0.0.1:${vite.httpServer.address().port}`;
    const workspaceFile = fileURLToPath(
      new URL("../../../../package.json", import.meta.url),
    );
    const outside = await fetch(`${webOrigin}/@fs/${workspaceFile}`);
    assert.equal(outside.status, 403, "Vite 不应公开整个工作区");
    const response = await fetch(`${webOrigin}/api/sessions`, {
      headers: { Origin: webOrigin },
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { synthetic: true });
    assert.deepEqual(received, [
      {
        url: "/api/sessions",
        host: new URL(webOrigin).host,
        origin: webOrigin,
      },
    ]);
  } finally {
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
    if (vite) await vite.close();
    if (api.listening)
      await new Promise((resolve) => {
        api.close(resolve);
        api.closeAllConnections();
      });
  }
});
