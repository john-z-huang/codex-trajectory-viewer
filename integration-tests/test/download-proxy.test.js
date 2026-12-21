import test from "node:test";
import { createPinDirectory } from "../../apps/server/test/support/pins.js";
import assert from "node:assert/strict";
import { history } from "../../apps/server/test/support/history.js";
import { createServer as createViteServer } from "vite";
import { createAppServer } from "@codex-trajectory/server";

async function listen(app) {
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${app.address().port}`;
}

test("Vite 转发完整协议历史，拒绝旧下载路由", async (t) => {
  const client = history();
  client.items[1].aggregatedOutput = "合成🌈".repeat(30000);
  const app = createAppServer({
    client,
    configDir: await createPinDirectory(t),
  });
  const apiBase = await listen(app);
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const vite = await createViteServer({
    configFile: false,
    server: {
      host: "127.0.0.1",
      port: 0,
      ws: false,
      proxy: { "/api": apiBase },
    },
    logLevel: "silent",
  });
  t.after(() => vite.close());
  await vite.listen();
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
  const [session] = await (await fetch(`${base}/api/sessions`)).json();
  const url = base + "/api/sessions/" + session.id;
  const detail = await (await fetch(url)).json();
  assert.deepEqual(detail.turns[0].items, client.items);
  assert.equal((await fetch(url + "?view=download&line=1")).status, 400);
});
