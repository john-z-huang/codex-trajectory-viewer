import { test } from "node:test";
import assert from "node:assert/strict";
import { createAppServer, discoverSessions } from "../../server-dist/index.js";
import { CodexAppServerProtocolImplWarp } from "../../server-dist/codex-app-server-protocol-impl-warp/index.js";
import { history, thread } from "../support/history.js";
import { once } from "node:events";
import { createPinDirectory } from "../support/pins.js";

test("归档、同树线程、完整工具输出和跨页历史", async (t) => {
  const client = history();
  const server = createAppServer({
    client,
    configDir: await createPinDirectory(t),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/sessions";
  assert.equal((await fetch(api + "/not-discovered")).status, 404);
  assert.equal(client.calls.length, 0);
  const list = await (await fetch(api)).json();
  assert.equal(list.length, 3);
  assert.equal(list.filter((t) => t.archived).length, 1);
  assert.deepEqual(
    client.calls.filter((c) => !c.p.ancestorThreadId).map((c) => c.p.archived),
    [false, true],
  );
  assert.ok(client.calls[0].p.sourceKinds.includes("subAgent"));
  assert.deepEqual(
    client.calls
      .filter((c) => c.p.ancestorThreadId)
      .map((c) => c.p.ancestorThreadId)
      .sort(),
    ["archive", "parent"],
  );
  const root = list.find((t) => t.threadId === "parent"),
    child = list.find((t) => t.threadId === "child");
  assert.equal(child.agent.parentThreadId, root.threadId);
  for (const id of [root.id, child.id]) {
    const detail = await (await fetch(api + "/" + id)).json();
    assert.deepEqual(detail.turns[0].items, client.items);
    assert.equal(detail.goal.objective, "只读验证");
    assert.equal(detail.turns[0].items[1].aggregatedOutput, "synthetic output");
  }
  const previous = await (
    await fetch(api + "/" + root.id + "?cursor=older")
  ).json();
  assert.equal(previous.turns[0].id, "earlier");
  assert.equal(previous.nextCursor, null);
  const n = client.calls.length;
  for (const suffix of [
    "/nope",
    "/" + root.id + "?view=raw",
    "/" + root.id + "?path=foo",
    "/" + root.id + "?method=turn/start",
    "/" + root.id + "?cursor=x&cursor=y",
  ])
    assert.ok([400, 404].includes((await fetch(api + suffix)).status));
  assert.equal((await fetch(api, { method: "POST" })).status, 405);
  assert.equal(client.calls.length, n);
});
test("重复游标停止，空页可以有后续，重复线程只列一次", async () => {
  let n = 0;
  const rows = await discoverSessions({
    async request(_method, params) {
      if (params.ancestorThreadId) return { data: [], nextCursor: null };
      return {
        data: ++n === 1 ? [] : [thread()],
        nextCursor: n === 1 ? "more" : null,
      };
    },
  });
  assert.equal(n, 3);
  assert.equal(rows.length, 1);
  await assert.rejects(
    discoverSessions({
      async request() {
        return { data: [], nextCursor: "same" };
      },
    }),
    /游标/,
  );
});
test("可选目标降级，跨线程和跨轮次数据不得混入", async () => {
  const mock = history();
  const send = mock.request;
  let fault = "thread/goal/get";
  mock.request = async (m, p) => {
    if (m !== fault) return send(m, p);
    if (m === "thread/read") return { thread: thread("bad") };
    if (m === "thread/items/list")
      return { data: [{ turnId: "wrong", item: { id: "i" } }] };
    throw Error("unsupported");
  };
  const api = new CodexAppServerProtocolImplWarp(mock);
  const child = (await api.list()).find((row) => row.threadId === "child");
  const read = () =>
    api.detail(
      child.id,
      new URL("http://localhost"),
      new AbortController().signal,
    );
  assert.equal((await read()).goal, undefined);
  fault = "thread/read";
  await assert.rejects(read(), /线程/);
  fault = "thread/items/list";
  await assert.rejects(read(), /轮次/);
});

test("附件分页按线程去重，失败和错误目标不污染轨迹", async () => {
  const mock = history();
  const send = mock.request;
  const cursors = [];
  let failed = false;
  mock.request = async (m, p) => {
    if (m === "thread/goal/get")
      return {
        goal: failed ? { threadId: "wrong", objective: "其他线程" } : null,
      };
    if (m !== "thread/attachment/list") return send(m, p);
    cursors.push([p.threadId, p.cursor]);
    const data = [{ id: "a", payload: false }];
    if (p.cursor) data.push({ id: "b", payload: 0 });
    return { data, nextCursor: !p.cursor || failed ? "more" : null };
  };
  const api = new CodexAppServerProtocolImplWarp(mock);
  const row = (await api.list()).find((r) => r.threadId === "parent");
  const read = (suffix = "") =>
    api.detail(
      row.id,
      new URL("http://localhost/" + suffix),
      new AbortController().signal,
    );
  const first = await read();
  assert.equal(first.goal, null);
  assert.deepEqual(first.attachments, [
    { id: "a", payload: false },
    { id: "b", payload: 0 },
  ]);
  await read("?cursor=older");
  assert.deepEqual(cursors, [
    ["parent", null],
    ["parent", "more"],
  ]);
  failed = true;
  const partial = await read();
  assert.equal(partial.goal, undefined);
  assert.equal(partial.attachments, undefined);
  assert.deepEqual(partial.turns[0].items, mock.items);
});

test("后代查询不可用时保留轨迹并标明关系不完整", async () => {
  const mock = history([thread()]);
  const request = mock.request;
  mock.request = async (m, p) => {
    if (p.ancestorThreadId) throw Error("unsupported");
    return request(m, p);
  };
  const api = new CodexAppServerProtocolImplWarp(mock);
  const [row] = await api.list();
  const detail = await api.detail(
    row.id,
    new URL("http://localhost"),
    new AbortController().signal,
  );
  assert.equal(detail.relationsIncomplete, true);
  assert.deepEqual(detail.turns[0].items, mock.items);
});
