import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer, request } from "node:http";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createLogWebServer } from "../host-dist/index.js";
import { parsePort, readWebConfig } from "../host-dist/config.js";

const runNode = promisify(execFile);

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

async function close(server) {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
}

async function fixture(t, handler = (_request, response) => response.writeHead(200, { "Content-Type": "application/json" }).end('{"files":[],"warnings":0}')) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctv-log-web-"));
  await mkdir(path.join(root, "dist"));
  await writeFile(path.join(root, "dist", "index.html"), "<h1>Standalone synthetic log app</h1>");
  await writeFile(path.join(root, "dist", "style.css"), "body { color: black; }");
  const api = createServer(handler);
  const apiPort = await listen(api);
  const web = createLogWebServer({ root, apiPort });
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(api); await rm(root, { recursive: true, force: true }); });
  return { root, api, web, apiPort, origin: "http://127.0.0.1:" + webPort };
}

async function withTimeout(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error("upstream did not close")), 3000); })]);
  } finally { clearTimeout(timer); }
}

test("static hosting preserves standalone HTML, CSP and symlink boundaries", async (t) => {
  const f = await fixture(t);
  const outside = path.join(f.root, "secret.txt");
  await writeFile(outside, "PRIVATE_STATIC_SENTINEL");
  await symlink(outside, path.join(f.root, "dist", "alias.txt"));
  assert.equal((await fetch(f.origin + "/alias.txt")).status, 404);
  const home = await fetch(f.origin + "/");
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Standalone/);
  assert.ok(home.headers.get("content-security-policy"));
  assert.equal(home.headers.get("x-content-type-options"), "nosniff");
  assert.equal(home.headers.get("referrer-policy"), "no-referrer");
  assert.match((await fetch(f.origin + "/style.css")).headers.get("content-type"), /text\/css/);
  assert.equal((await fetch(f.origin + "/favicon.ico")).status, 204);
  for (const resource of ["/%2e%2e/secret.txt", "/..%2fsecret.txt", "/%zz", "/missing.js"]) {
    const response = await fetch(f.origin + resource);
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /PRIVATE_STATIC_SENTINEL/);
  }
});

test("the Web host rejects unsafe Hosts and writes, and proxies only existing log routes", async (t) => {
  const seen = [];
  const f = await fixture(t, (incoming, response) => {
    seen.push({ url: incoming.url, host: incoming.headers.host, method: incoming.method });
    response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
  assert.equal((await fetch(f.origin + "/api/logs", { method: "POST", body: "must not persist" })).status, 405);
  for (const host of ["rebind.invalid", "localhost/other", "user@localhost", "localhost:invalid"]) {
    const unsafeHostStatus = await new Promise((resolve, reject) => {
      const incoming = request(f.origin + "/api/logs", { headers: { host } }, (response) => { response.resume(); resolve(response.statusCode); });
      incoming.once("error", reject); incoming.end();
    });
    assert.equal(unsafeHostStatus, 403);
  }
  for (const route of ["/api/sessions", "/api/logs/file/raw", "/api/logs/file/download/extra", "/api/logs/", "/api/logs-other"]) {
    assert.equal((await fetch(f.origin + route)).status, 404);
  }
  assert.equal(seen.length, 0);
  for (const route of ["/api/logs", "/api/logs/synthetic-id?q=%E4%B8%AD%E6%96%87%26literal&afterLine=0", "/api/logs/synthetic-id/download?revision=signed-synthetic-revision"]) {
    assert.equal((await fetch(f.origin + route)).status, 200);
  }
  assert.deepEqual(seen, ["/api/logs", "/api/logs/synthetic-id?q=%E4%B8%AD%E6%96%87%26literal&afterLine=0", "/api/logs/synthetic-id/download?revision=signed-synthetic-revision"].map((url) => ({ url, host: "127.0.0.1:" + f.apiPort, method: "GET" })));
});

test("proxy preserves snapshot conflicts and gives readable errors when the API is offline", async (t) => {
  const conflict = JSON.stringify({ error: "合成日志快照已变化", code: "revision_conflict" });
  const f = await fixture(t, (_incoming, response) => response.writeHead(409, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(conflict) }).end(conflict));
  const response = await fetch(f.origin + "/api/logs/synthetic-id?revision=old");
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("content-length"), String(Buffer.byteLength(conflict)));
  assert.equal(await response.text(), conflict);
  await close(f.api);
  const offline = await fetch(f.origin + "/api/logs");
  assert.equal(offline.status, 502);
  const error = await offline.json();
  assert.equal(error.code, "log_service_unavailable");
  assert.match(error.error, /本机日志服务/);
  assert.equal((await fetch(f.origin + "/")).status, 200);
});

test("snapshot downloads stream identical bytes and headers while the client pauses reading", async (t) => {
  const chunk = Buffer.from("synthetic log line 中文\n".repeat(2048));
  const count = 96;
  const expectedHash = createHash("sha256");
  for (let index = 0; index < count; index += 1) expectedHash.update(chunk);
  let backpressure = 0;
  const f = await fixture(t, (_incoming, response) => {
    response.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Content-Disposition": 'attachment; filename="synthetic.jsonl"', "Content-Length": chunk.length * count });
    let index = 0;
    function write() {
      while (index < count) {
        index += 1;
        if (!response.write(chunk)) { backpressure += 1; response.once("drain", write); return; }
      }
      response.end();
    }
    write();
  });
  const result = await new Promise((resolve, reject) => {
    const incoming = request(f.origin + "/api/logs/synthetic-id/download?revision=snapshot", (response) => {
      response.pause();
      const hash = createHash("sha256");
      let bytes = 0;
      response.on("data", (value) => { hash.update(value); bytes += value.length; });
      response.once("error", reject);
      response.once("end", () => resolve({ hash: hash.digest("hex"), bytes, headers: response.headers }));
      setTimeout(() => response.resume(), 30);
    });
    incoming.once("error", reject); incoming.end();
  });
  assert.equal(result.hash, expectedHash.digest("hex"));
  assert.equal(result.bytes, chunk.length * count);
  assert.equal(result.headers["content-length"], String(chunk.length * count));
  assert.equal(result.headers["content-disposition"], 'attachment; filename="synthetic.jsonl"');
  assert.match(result.headers["content-type"], /application\/x-ndjson/);
  assert.ok(backpressure > 0);
});

test("cancelling a proxied download closes the upstream stream", async (t) => {
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });
  const f = await fixture(t, (_incoming, response) => {
    response.writeHead(200, { "Content-Type": "application/x-ndjson" });
    const timer = setInterval(() => response.write(Buffer.alloc(65536, 120)), 5);
    response.once("close", () => { clearInterval(timer); resolveClosed(); });
  });
  await new Promise((resolve, reject) => {
    const incoming = request(f.origin + "/api/logs/synthetic-id/download?revision=snapshot", (response) => {
      response.once("data", () => { response.destroy(); incoming.destroy(); resolve(); });
      response.once("error", reject);
    });
    incoming.once("error", reject); incoming.end();
  });
  await withTimeout(closed);
});

test("ports accept only explicit integer TCP ports and retain separate defaults", () => {
  assert.deepEqual(readWebConfig({}), { webPort: 5174, apiPort: 4318 });
  assert.deepEqual(readWebConfig({ CTV_LOG_WEB_PORT: "5324", CTV_LOG_VIEWER_PORT: "4428" }), { webPort: 5324, apiPort: 4428 });
  for (const value of ["", " ", "0", "65536", "4318.5", "1e3", "-1", "http://remote.invalid", NaN, Infinity]) {
    assert.throws(() => parsePort(value, "TEST_PORT", 5174), /TEST_PORT/);
  }
  assert.throws(() => createLogWebServer({ apiPort: 0 }), /CTV_LOG_VIEWER_PORT/);
  assert.throws(() => readWebConfig({ CTV_LOG_WEB_PORT: "4318", CTV_LOG_VIEWER_PORT: "4318" }), /不同端口/);
});

test("production startup exits unsuccessfully when its loopback port is occupied", async (t) => {
  const f = await fixture(t);
  await assert.rejects(runNode(process.execPath, [fileURLToPath(new URL("../host-dist/index.js", import.meta.url))], {
    env: { ...process.env, CTV_LOG_WEB_PORT: new URL(f.origin).port, CTV_LOG_VIEWER_PORT: String(f.apiPort) },
  }), (error) => error.code === 1 && /启动失败/.test(error.stderr));
});
