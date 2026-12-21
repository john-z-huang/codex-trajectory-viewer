import test from "node:test";
import assert from "node:assert/strict";
import { discoverSessions } from "../../server-dist/index.js";
import {
  CodexAppServerProtocolImplWarp,
  HistoryError,
} from "../../server-dist/codex-app-server-protocol-impl-warp/index.js";
import { history, thread } from "../support/history.js";

const guardian = (id, parentThreadId) =>
  thread(id, {
    source: { subAgent: { other: "guardian" } },
    name: "Guardian review",
    parentThreadId,
  });

function child(id, parentThreadId) {
  return thread(id, {
    preview: "",
    parentThreadId,
    source: {
      subAgent: {
        thread_spawn: {
          parent_thread_id: parentThreadId,
          agent_path: "/root/" + id,
          depth: 1,
        },
      },
    },
  });
}

test("按祖先分页发现空预览代理，保留直接父级并单独补齐 Guardian 元数据", async () => {
  const client = history([
    thread(),
    child("worker", "parent"),
    guardian("review", "parent"),
    guardian("nested-review", "worker"),
    thread("known", {
      threadSource: "guardian_review",
      parentThreadId: "parent",
    }),
  ]);
  const send = client.request;
  client.request = async (method, params) => {
    const reply = await send(method, params);
    if (!params.ancestorThreadId) return reply;
    assert.equal(params.ancestorThreadId, "parent");
    if (!params.cursor) return { ...reply, nextCursor: "descendants" };
    assert.equal(params.cursor, "descendants");
    return {
      data: [...reply.data, child("nested", "worker")],
      nextCursor: null,
    };
  };
  const rows = await discoverSessions(client);
  const byId = new Map(rows.map((s) => [s.threadId, s]));
  assert.equal(rows.length, 6);
  assert.equal(byId.get("worker").agent.parentThreadId, "parent");
  assert.equal(byId.get("nested").agent.parentThreadId, "worker");
  assert.equal(byId.get("review").parentThreadId, "parent");
  assert.equal(byId.get("nested-review").parentThreadId, "worker");
  assert.equal(byId.get("review").guardian, true);
  assert.equal(byId.get("review").agent, null);
  assert.deepEqual(
    client.calls.filter((c) => c.method !== "thread/list"),
    ["review", "nested-review"].map((threadId) => ({
      method: "thread/read",
      p: { threadId, includeTurns: false },
    })),
  );
});

test("补查失败或跨线程响应保留原记录，不按标题、同树 ID 或目录猜测父会话", async () => {
  const client = history([
    thread("root", { name: "Guardian review" }),
    guardian("missing", "root"),
    guardian("mismatch", "root"),
    { ...child("visible", "root"), preview: "visible" },
  ]);
  const send = client.request;
  client.request = async (method, params) => {
    if (params.ancestorThreadId || params.threadId === "missing")
      throw Error("unavailable");
    if (params.threadId === "mismatch")
      return { thread: guardian("other", "root") };
    return send(method, params);
  };
  const rows = await discoverSessions(client);
  assert.equal(rows.length, 4);
  assert.equal(rows.find((s) => s.threadId === "root").guardian, false);
  assert.equal(
    rows.find((s) => s.threadId === "visible").parentThreadId,
    "root",
  );
  assert.deepEqual(
    rows.filter((s) => s.guardian).map((s) => s.parentThreadId),
    [null, null],
  );
});

test("关系查询连接中断时不返回不完整的会话列表", async () => {
  const client = history([thread()]);
  const send = client.request;
  client.request = async (method, params) => {
    if (params.ancestorThreadId) throw new HistoryError("连接中断", 503);
    return send(method, params);
  };
  await assert.rejects(discoverSessions(client), { status: 503 });
});

test("按根线程补齐跨目录代理，逐页核对直接父级，不引入其他项目", async () => {
  const root = thread();
  const worker = { ...child("worker", root.id), cwd: "/worktree" };
  const nested = { ...child("nested", worker.id), cwd: "/other" };
  const unrelated = thread("other", { cwd: "/other" });
  const client = history([root, worker, unrelated]);
  const send = client.request;
  client.request = async (method, params) => {
    const reply = await send(method, params);
    if (!params.ancestorThreadId) return reply;
    assert.equal(params.ancestorThreadId, root.id);
    assert.equal(params.useStateDbOnly, true);
    if (params.cursor) return reply;
    // 子线程可能比直接父级先到。即使服务忽略了实验参数也不能接收无关分支。
    return {
      data: [
        nested,
        unrelated,
        child("stray", unrelated.id),
        child("cycle", "cycle"),
      ],
      nextCursor: "parents",
    };
  };
  const rows = await discoverSessions(client, { cwd: [root.cwd] });
  assert.deepEqual(
    rows.map(({ threadId, parentThreadId, cwd }) => [
      threadId,
      parentThreadId,
      cwd,
    ]),
    [
      ["nested", "worker", nested.cwd],
      ["parent", null, root.cwd],
      ["worker", "parent", worker.cwd],
    ],
  );
  assert.ok(client.calls.every(({ method }) => method === "thread/list"));
});

test("按已读活动补查列表遗漏的代理，只开放核实过直接父级的详情", async () => {
  const worker = (id, parentThreadId = "parent") =>
    thread(id, {
      preview: "",
      source: { subAgent: { other: "worker" } },
      parentThreadId,
    });
  const client = history([
    thread(),
    worker("new"),
    worker("other", "another"),
    worker("state"),
    {
      ...child("conflict", "another"),
      cwd: "/other",
      parentThreadId: "parent",
    },
  ]);
  client.items.push(
    { type: "subAgentActivity", id: "started", agentThreadId: "new" },
    {
      type: "collabAgentToolCall",
      id: "wait",
      tool: "wait",
      senderThreadId: "parent",
      receiverThreadIds: ["new", "other", "missing", "wrong", "conflict"],
      agentsStates: { state: {}, new: {} },
    },
  );
  const send = client.request;
  client.request = async (method, params) => {
    if (params.threadId === "wrong") return { thread: worker("different") };
    if (params.threadId === "missing") throw new HistoryError("未找到");
    return send(method, params);
  };
  const api = new CodexAppServerProtocolImplWarp(client);
  const list = await api.list({ cwd: [thread().cwd] });
  assert.deepEqual(
    list.map((row) => row.threadId),
    ["parent"],
  );
  const read = (id) =>
    api.detail(id, new URL("http://localhost"), new AbortController().signal);
  const detail = await read(list[0].id);
  assert.deepEqual(detail.relatedSessions.map((row) => row.threadId).sort(), [
    "new",
    "state",
  ]);
  assert.equal(detail.relatedSessions[0].archived, null);
  assert.equal(client.calls.filter(({ p }) => p.threadId === "new").length, 1);
  assert.ok(
    client.calls
      .filter(({ method }) => method === "thread/read")
      .every(({ p }) => p.includeTurns === false),
  );
  await assert.rejects(read(Buffer.from("other").toString("base64url")), {
    status: 404,
  });
  const workerDetail = await read(
    detail.relatedSessions.find((row) => row.threadId === "new").id,
  );
  assert.equal(workerDetail.thread.id, "new");
});
