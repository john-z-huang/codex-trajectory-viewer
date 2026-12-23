import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CodexAppServerProtocolImpl } from "../../server-dist/codex-app-server-protocol-impl/index.js";
import {
  CodexClient,
  CodexAppServerProtocolImplWarp,
} from "../../server-dist/codex-app-server-protocol-impl-warp/index.js";
import { history } from "../support/history.js";

test("协议收发保留原消息，按 ID 匹配双向并发、错误和通知", async () => {
  const sent = [],
    incoming = [];
  const impl = new CodexAppServerProtocolImpl((m) => sent.push(m), {
    request: (r) => incoming.push(r),
    notification: (n) => incoming.push(n),
  });
  const a = { method: "thread/list", id: "1", params: {} },
    b = { method: "thread/read", id: 1, params: { threadId: "target" } };
  const first = impl.request(a),
    second = impl.request(b);
  await assert.rejects(impl.request(b), /Duplicate/);
  impl.notify({ method: "initialized" });
  assert.deepEqual(sent, [a, b, { method: "initialized" }]);
  impl.receive({ id: 1, result: { thread: { id: "target" } } });
  impl.receive({
    id: "1",
    error: { code: 42, message: "test", data: { extra: 1 } },
  });
  assert.deepEqual(await second, { thread: { id: "target" } });
  await assert.rejects(first, { code: 42, data: { extra: 1 } });
  const request = {
    method: "item/commandExecution/requestApproval",
    params: {},
    id: 2,
  };
  const notice = { method: "thread/status/changed", params: {} };
  impl.receive(request);
  impl.receive(notice);
  assert.deepEqual(incoming, [request, notice]);
  impl.reject(request, { code: -32601, message: "unsupported" });
  assert.deepEqual(sent.at(-1), {
    id: 2,
    error: { code: -32601, message: "unsupported" },
  });
  const pending = impl.request(a);
  impl.disconnect(new Error("closed"));
  await assert.rejects(pending, /closed/);
});

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "test-app-server-"));
  const binary = fileURLToPath(
    new URL("../support/fake-codex.js", import.meta.url),
  );
  const client = new CodexClient({
    home,
    sqliteHome: home,
    binary,
    timeoutMs: 1500,
  });
  t.after(async () => {
    await client.close();
    await rm(home, { recursive: true, force: true });
  });
  return { client, home };
}
test("只读客户端复用连接，拒绝所有非查询，不向服务发送启动智能体指令", async (t) => {
  const { client, home } = await fixture(t);
  await writeFile(join(home, "capture"), "");
  for (const m of [
    "thread/attachment/add",
    "thread/attachment/remove",
    "thread/start",
    "thread/resume",
    "thread/fork",
    "turn/start",
    "command/exec",
    "thread/archive",
    "account/login/start",
    "initialize",
    "toString",
  ])
    await assert.rejects(client.request(m, {}), { status: 403 });
  const api = new CodexAppServerProtocolImplWarp(client);
  const [row] = await api.list();
  await api.detail(
    row.id,
    new URL("http://localhost"),
    new AbortController().signal,
  );
  await client.close();
  await assert.rejects(client.request("thread/list", {}), { status: 503 });
  assert.deepEqual(
    (await readFile(join(home, "capture"), "utf8")).trim().split("\n"),
    [
      "initialize",
      "initialized",
      "thread/list",
      "thread/list",
      "thread/list",
      "thread/read",
      "thread/turns/list",
      "thread/goal/get",
      "thread/attachment/list",
    ],
  );
});
test("初始化超时、无效响应与重连", async (t) => {
  const { client, home } = await fixture(t);
  for (const [flag, status] of [
    ["timeout", 504],
    ["broken", 502],
    ["invalid-init", 502],
    ["interrupted", 503],
  ]) {
    await writeFile(join(home, flag), "");
    await assert.rejects(client.request("thread/list", {}), { status });
    await rm(join(home, flag));
  }
  assert.equal(
    (await client.request("thread/list", { archived: false })).data.length,
    1,
  );
});
test("分页读取按输入顺序返回并限制为两个并发轮次", async () => {
  const client = history(),
    original = client.request;
  let active = 0,
    peak = 0;
  client.request = async (method, p) => {
    if (method === "thread/turns/list")
      return {
        data: ["3", "2", "1"].map((id) => ({
          id,
          items: [],
          itemsView: "notLoaded",
        })),
        nextCursor: null,
      };
    if (method !== "thread/items/list") return original(method, p);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) =>
      setTimeout(resolve, p.turnId === "3" ? 25 : 2),
    );
    active--;
    return {
      data: [{ turnId: p.turnId, item: { id: "item-" + p.turnId } }],
      nextCursor: null,
    };
  };
  const api = new CodexAppServerProtocolImplWarp(client);
  const child = (await api.list()).find((s) => s.threadId === "child");
  const result = await api.detail(
    child.id,
    new URL("http://localhost"),
    new AbortController().signal,
  );
  assert.equal(peak, 2);
  assert.deepEqual(
    result.turns.map((t) => t.items[0].id),
    ["item-1", "item-2", "item-3"],
  );
});
