import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAppServer } from "../../server-dist/index.js";
import { history, thread } from "../support/history.js";
import { createPinDirectory } from "../support/pins.js";

async function setup(t, pins = null) {
  const configDir = await createPinDirectory(t, pins);
  const client = history([
    thread("root", { cwd: "/work/a" }),
    thread("old", { cwd: "/work/a", archived: true }),
    thread("other", { cwd: "/more/a", name: "会话关键字" }),
    thread("third", { cwd: "/work/third", archived: true }),
  ]);
  const server = createAppServer({ client, configDir });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  const config = base + "pinned-projects";
  const put = (body, headers = {}) =>
    fetch(config, {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return {
    client,
    config,
    put,
    file: join(configDir, "pinned-projects.json"),
    list: base + "sessions",
  };
}

test("首次空列表不触发查询，保存和清空置顶项目只影响本地配置和对应目录", async (t) => {
  const { client, config, put, file, list } = await setup(t);
  assert.deepEqual(await (await fetch(list)).json(), []);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {
    pinnedProjects: [],
  });
  assert.equal(client.calls.length, 0);
  const saved = await put({ pinnedProjects: ["/work/a/", "/work/a"] });
  assert.deepEqual(await saved.json(), { pinnedProjects: ["/work/a"] });
  assert.deepEqual(
    await (await fetch(config)).json(),
    JSON.parse(await readFile(file, "utf8")),
  );
  const rows = await (await fetch(list)).json();
  assert.deepEqual(rows.map((s) => s.threadId).sort(), ["old", "root"]);
  assert.ok(
    client.calls.every((c) => c.method === "thread/list" && c.p.useStateDbOnly),
  );
  for (const { p } of client.calls) {
    if (p.ancestorThreadId) {
      assert.ok(["root", "old"].includes(p.ancestorThreadId));
      assert.equal(p.cwd, undefined);
    } else assert.deepEqual(p.cwd, ["/work/a"]);
  }
  const count = client.calls.length;
  await put({ pinnedProjects: [] });
  assert.deepEqual(await (await fetch(list)).json(), []);
  assert.equal(client.calls.length, count);
});

test("按需搜索仅为命中目录加载关系列表，精确路径不枚举其他目录，保留已打开详情", async (t) => {
  const { client, list } = await setup(t, ["/work/a"]);
  const query = async (q) =>
    (await fetch(list + "?q=" + encodeURIComponent(q))).json();
  const [item] = await query("会话关键字");
  assert.equal(item.threadId, "other");
  assert.ok(
    client.calls.filter((c) => !c.p.cwd).every((c) => c.p.useStateDbOnly),
  );
  assert.deepEqual(
    client.calls
      .filter((c) => c.p.ancestorThreadId)
      .map((c) => c.p.ancestorThreadId),
    ["other"],
  );
  client.calls.length = 0;
  assert.deepEqual(
    (await query("/work/third")).map((s) => s.threadId),
    ["third"],
  );
  for (const { p } of client.calls) {
    assert.ok(p.useStateDbOnly);
    if (p.ancestorThreadId) assert.equal(p.ancestorThreadId, "third");
    else assert.deepEqual(p.cwd, ["/work/third"]);
  }
  assert.deepEqual(await query("/work/a"), []);
  assert.deepEqual(await query("absent"), []);
  assert.equal((await fetch(list + "?q=")).status, 400);
  assert.equal((await fetch(list + "?q=a&cwd=/foo")).status, 400);
  await fetch(list);
  assert.equal((await fetch(list + "/" + item.id)).status, 200);
});

test("置顶配置拒绝非法内容和跨站修改，配置损坏时不回退到全库查询", async (t) => {
  const { client, file, put, list } = await setup(t, ["/work/a"]);
  const original = await readFile(file, "utf8");
  for (const body of [
    {},
    { pinnedProjects: ["relative"] },
    { pinnedProjects: [42] },
    { pinnedProjects: [], file: "/other" },
  ])
    assert.equal((await put(body)).status, 400);
  assert.equal(
    (await put({ pinnedProjects: [] }, { origin: "http://example.invalid" }))
      .status,
    403,
  );
  assert.equal(
    (await put({ pinnedProjects: [] }, { "content-type": "text/plain" }))
      .status,
    415,
  );
  assert.equal(
    (await put({ pinnedProjects: ["/" + "a".repeat(65536)] })).status,
    413,
  );
  assert.equal(await readFile(file, "utf8"), original);
  await writeFile(file, "broken");
  assert.equal((await fetch(list)).status, 500);
  assert.equal((await put({ pinnedProjects: [] })).status, 500);
  assert.equal(await readFile(file, "utf8"), "broken");
  assert.equal(client.calls.length, 0);
});
