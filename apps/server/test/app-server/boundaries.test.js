import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  CodexClient,
  discoverSessions,
  CodexAppServerProtocolImplWarp,
} from "../../server-dist/codex-app-server-protocol-impl-warp/index.js";
import { history, thread } from "../support/history.js";

test("保留冲突来源、路径和角色，自定义来源不当作子代理", async () => {
  const client = history([
    thread("a", {
      parentThreadId: "p",
      source: {
        subAgent: {
          thread_spawn: {
            parent_thread_id: "other",
            depth: 2,
            agent_path: "/root/worker",
            agent_role: "worker",
          },
        },
      },
    }),
    thread("b", { source: { custom: "custom" } }),
  ]);
  const [a, b] = await discoverSessions(client);
  assert.equal(a.agent.conflict, true);
  assert.equal(a.agent.parentThreadId, "p");
  assert.equal(a.agent.sourceParentThreadId, "other");
  assert.equal(a.agent.agentPath, "/root/worker");
  assert.equal(a.agent.role, "worker");
  assert.equal(a.agent.depth, 2);
  assert.equal(b.source, "custom");
  assert.equal(b.agent, null);
});
test("CLI 不存在时返回可重试错误，关闭时等待子进程资源回收", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "missing-codex-"));
  const client = new CodexClient({
    home,
    sqliteHome: home,
    binary: join(home, "missing"),
  });
  t.after(async () => {
    await client.close();
    await rm(home, { recursive: true, force: true });
  });
  await assert.rejects(client.request("thread/list", {}), { status: 503 });
});
test("分页保留原始条目和外层时间，取消后不继续读取后续页", async () => {
  const client = history(),
    original = client.request;
  const api = new CodexAppServerProtocolImplWarp(client);
  const row = (await api.list()).find((s) => s.threadId === "child");
  const abort = new AbortController();
  const item = { type: "futureActivity", id: "x", startedAtMs: 12 };
  let stop = false,
    count = 0;
  client.request = async (m, p) => {
    if (m !== "thread/items/list") return original(m, p);
    count++;
    if (stop) abort.abort();
    return {
      data: [{ turnId: p.turnId, item, startedAtMs: 10, completedAtMs: 50 }],
      nextCursor: stop ? "more" : null,
    };
  };
  const read = () =>
    api.detail(row.id, new URL("http://localhost"), abort.signal);
  const [turn] = (await read()).turns;
  assert.deepEqual(turn.items, [item]);
  assert.deepEqual(turn.itemTimes.x, { startedAtMs: 10, completedAtMs: 50 });
  stop = true;
  await assert.rejects(read());
  assert.equal(count, 2);
});
