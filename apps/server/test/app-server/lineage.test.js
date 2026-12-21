import test from "node:test";
import assert from "node:assert/strict";
import { discoverSessions } from "../../server-dist/index.js";
import { HistoryError } from "../../server-dist/codex-app-server-protocol-impl-warp/index.js";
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
