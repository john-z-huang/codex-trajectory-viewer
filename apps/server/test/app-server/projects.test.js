import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createAppServer } from "../../server-dist/index.js";
import { history, thread } from "../support/history.js";
import { createPinDirectory } from "../support/pins.js";

async function start(t, client) {
  const configDir = await createPinDirectory(t, ["/one/demo"]);
  const server = createAppServer({ client, configDir });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return "http://127.0.0.1:" + server.address().port + "/api";
}

test("全部项目包含未置顶、归档和未知目录，按根项目计数，选择项目才登记详情", async (t) => {
  const client = history([
    thread("root", { name: "  主会话  ", cwd: "/one/demo" }),
    thread("child", {
      preview: "",
      cwd: "/agent",
      source: { subAgent: { thread_spawn: { parent_thread_id: "root" } } },
      updatedAt: 1700000010,
    }),
    thread("review", {
      source: { subAgent: { other: "guardian" } },
      cwd: "/review",
      parentThreadId: "child",
    }),
    thread("old", { cwd: "/two/demo", archived: true, updatedAt: 1700000009 }),
    thread("unknown", { cwd: "" }),
    thread("orphan", { cwd: "/agent", parentThreadId: "missing" }),
  ]);
  const base = await start(t, client);
  const projects = await (await fetch(base + "/projects")).json();
  assert.deepEqual(
    projects.map(({ name, cwd, sessionCount }) => ({
      name,
      cwd,
      sessionCount,
    })),
    [
      { name: "demo", cwd: "/one/demo", sessionCount: 3 },
      { name: "demo", cwd: "/two/demo", sessionCount: 1 },
      { name: "项目未知", cwd: "", sessionCount: 2 },
    ],
  );
  assert.equal(new Set(projects.map((p) => p.id)).size, 3);
  assert.deepEqual(
    projects.map((p) => p.rootSessionCount),
    [1, 1, 1],
  );
  assert.ok(
    client.calls.every(
      ({ method, p }) =>
        (method === "thread/list" && p.useStateDbOnly && !p.cwd) ||
        (method === "thread/read" && p.includeTurns === false),
    ),
  );
  const count = client.calls.length;
  const query = async ({ id }) =>
    (await fetch(base + "/projects/" + id + "/sessions")).json();
  const key = Buffer.from("root").toString("base64url");
  assert.equal((await fetch(base + "/sessions/" + key)).status, 404);
  const rows = await query(projects[0]);
  assert.deepEqual(
    rows.map((r) => r.threadId),
    ["child", "review", "root"],
  );
  assert.ok(
    rows.every((r) => r.projectCwd === "/one/demo" && r.treeId === "same-tree"),
  );
  assert.equal(rows[0].cwd, "/agent");
  assert.equal(rows[0].title, "child");
  assert.equal(rows[2].id, key);
  assert.equal(rows[2].sessionId, "root");
  assert.equal(rows[2].title, "主会话");
  const [old] = await query(projects[1]);
  assert.equal(old.title, "合成会话 old");
  assert.equal(old.archived, true);
  assert.equal((await query(projects[2])).length, 2);
  assert.equal(client.calls.length, count);
  assert.equal((await fetch(base + "/sessions/" + key)).status, 200);
});

test("目录只计活动和归档根会话，不将缺少父级的代理当成根会话", async (t) => {
  const client = history([
    thread("main", { cwd: "/project" }),
    thread("old", { cwd: "/project", archived: true }),
    thread("worker", { cwd: "/agents", threadSource: "subagent" }),
    thread("guardian", { cwd: "/agents", threadSource: "guardian_review" }),
  ]);
  const base = await start(t, client);
  const projects = await (await fetch(base + "/projects")).json();
  const counts = Object.fromEntries(
    projects.map((p) => [p.cwd, [p.rootSessionCount, p.sessionCount]]),
  );
  assert.deepEqual(counts, { "/project": [2, 2], "/agents": [0, 2] });
});

test("目录逐页去重，失败不发布部分结果，刷新后移除消失的项目并保留已打开详情", async (t) => {
  const client = history([thread("a")]);
  const original = client.request;
  let mode = "initial";
  client.request = async (method, p) => {
    if (method !== "thread/list" || p.ancestorThreadId)
      return original(method, p);
    if (mode === "empty") return { data: [], nextCursor: null };
    return {
      data: p.cursor || p.archived ? [thread("a")] : [],
      nextCursor:
        mode === "broken" || (!p.cursor && !p.archived) ? "more" : null,
    };
  };
  const base = await start(t, client);
  const url = base + "/projects";
  const [project] = await (await fetch(url)).json();
  assert.equal(project.sessionCount, 1);
  assert.equal(project.rootSessionCount, 1);
  const sessions = url + "/" + project.id + "/sessions";
  mode = "broken";
  assert.equal((await fetch(url)).status, 502);
  const [row] = await (await fetch(sessions)).json();
  assert.equal(row.archived, false);
  mode = "empty";
  assert.deepEqual(await (await fetch(url)).json(), []);
  assert.equal((await fetch(sessions)).status, 404);
  assert.equal((await fetch(base + "/sessions/" + row.id)).status, 200);
});

test("同树线程存在冲突和循环父级时按各自工作目录统计", async (t) => {
  const client = history([
    thread("root", { cwd: "/one" }),
    thread("conflict", {
      cwd: "/two",
      parentThreadId: "root",
      source: { subAgent: { thread_spawn: { parent_thread_id: "other" } } },
    }),
    thread("left", { cwd: "/one", parentThreadId: "right" }),
    thread("right", { cwd: "/two", parentThreadId: "left" }),
  ]);
  const base = (await start(t, client)) + "/projects";
  const projects = await (await fetch(base)).json();
  assert.equal(projects.length, 2);
  for (const project of projects) {
    const rows = await (
      await fetch(base + "/" + project.id + "/sessions")
    ).json();
    assert.equal(project.sessionCount, 2);
    assert.equal(project.rootSessionCount, project.cwd === "/one" ? 1 : 0);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.cwd === project.cwd));
  }
});

test("项目查询拒绝未知标识、任意路径、额外参数和写操作", async (t) => {
  const client = history();
  const url = (await start(t, client)) + "/projects";
  for (const suffix of [
    "?cwd=/work",
    "/unknown/sessions",
    "/%2Fwork/sessions",
    "/unknown/sessions?method=thread/list",
  ]) {
    assert.equal((await fetch(url + suffix)).status, 404);
  }
  assert.equal((await fetch(url, { method: "PUT" })).status, 405);
  assert.equal(client.calls.length, 0);
});
