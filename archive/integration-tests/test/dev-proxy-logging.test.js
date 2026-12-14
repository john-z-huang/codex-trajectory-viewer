import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createServer as createViteServer } from "vite";
import viteConfig from "../../trajectory-web/vite.config.js";
import { createAppServer } from "../../trajectory-server/server-dist/index.js";
import { createAppLogger } from "../../trajectory-server/server-dist/logger.js";

test("the configured Vite proxy preserves browser log origin and rejects cross-origin writes", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "ctv-dev-log-origin-"));
  const home = path.join(temp, "synthetic-codex");
  const source = path.join(home, "sessions/synthetic.jsonl");
  let api;
  let vite;
  const records = [];
  const forwarded = [];
  const logger = createAppLogger({ sink: { async write(record) { records.push(record); }, async close() {} } });
  try {
    await mkdir(path.dirname(source), { recursive: true });
    await writeFile(source, JSON.stringify({ type: "session_meta", payload: { id: "synthetic-dev-origin", cwd: "/synthetic/project" } }) + "\n");
    const hash = async () => createHash("sha256").update(await readFile(source)).digest("hex");
    const initialHash = await hash();
    api = createAppServer({ home, sqliteHome: home, root: temp, logger });
    api.prependListener("request", request => {
      if (request.url === "/api/logs") forwarded.push({ host: request.headers.host, origin: request.headers.origin });
    });
    await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
    const apiOrigin = "http://127.0.0.1:" + api.address().port;
    const configured = viteConfig.server.proxy["/api"];
    assert.ok(configured, "the application must configure its API proxy");
    // Change only the destination; exercise the actual proxy shape and options.
    const proxy = typeof configured === "string" ? apiOrigin : { ...configured, target: apiOrigin };
    vite = await createViteServer({
      configFile: false,
      server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, proxy: { "/api": proxy } },
      logLevel: "silent",
    });
    await vite.listen();
    const webOrigin = "http://127.0.0.1:" + vite.httpServer.address().port;
    const body = JSON.stringify({ events: [{ event: "browser_tab", action: "open", client_id: randomUUID(), event_id: randomUUID(), client_time: "2026-11-06T00:00:00.000Z", client_seq: 1 }] });
    const post = (base, origin) => fetch(base + "/api/logs", {
      method: "POST", headers: { "Content-Type": "application/json", ...(origin === undefined ? {} : { Origin: origin }) }, body, signal: AbortSignal.timeout(5000),
    });
    const accepted = await post(webOrigin, webOrigin);
    assert.equal(accepted.status, 200, "same-origin browser logs must pass through the configured dev proxy");
    assert.equal((await accepted.json()).persisted, true);
    assert.deepEqual(forwarded[0], { host: new URL(webOrigin).host, origin: webOrigin });
    for (const origin of ["https://attacker.invalid", "null", undefined, apiOrigin]) {
      const rejected = await post(webOrigin, origin);
      assert.equal(rejected.status, 403);
      assert.equal((await rejected.json()).code, "invalid_origin");
    }
    const directMismatch = await post(apiOrigin, webOrigin);
    assert.equal(directMismatch.status, 403, "the API must retain strict origin validation");
    assert.equal((await directMismatch.json()).code, "invalid_origin");
    assert.equal((await fetch(webOrigin + "/api/sessions", { signal: AbortSignal.timeout(5000) })).status, 200);
    assert.equal(await hash(), initialHash);
    assert.equal(records.filter(record => record.event === "browser_tab").length, 1);
  } finally {
    if (vite) await vite.close();
    if (api) await new Promise(resolve => { api.close(resolve); api.closeAllConnections(); });
    await logger.close();
    await rm(temp, { recursive: true, force: true });
  }
});
