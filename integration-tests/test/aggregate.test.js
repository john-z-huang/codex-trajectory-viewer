import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAppServer } from "../../trajectory-server/server-dist/index.js";
import { createRolloutHome } from "../../trajectory-server/test/rollout/fixtures/rollout-reader.js";
import { AggregateStore } from "../../trajectory-web/src/components/session-aggregate/store.ts";
import { projectRolloutLines } from "../../trajectory-web/src/lib/rollout.ts";

function historyFixture(file) {
  const db = new DatabaseSync(file);
  try {
    db.exec(
      "CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,parent_turn_id TEXT); CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,item_json TEXT)",
    );
    const add = db.prepare("INSERT INTO thread_items VALUES(?,?,?,?)");
    const turn = db.prepare("INSERT INTO thread_turns VALUES(?,?,?)");
    for (let i = 1; i <= 51; i++)
      turn.run("child", "t" + i, i === 51 ? "p" : null);
    turn.run("nested", "last", "t51");
    const delegate = (id) =>
      JSON.stringify({
        type: "subAgentActivity",
        kind: "started",
        id: "command",
        agentThreadId: id,
      });
    for (let i = 1; i <= 50; i++)
      add.run(
        "child",
        "t51",
        i,
        JSON.stringify({ type: "agentMessage", text: "m" + i }),
      );
    add.run("child", "t51", 51, delegate("nested"));
    add.run(
      "nested",
      "last",
      1,
      JSON.stringify({ type: "agentMessage", text: "SQLite-only answer" }),
    );
    add.run(
      "other",
      "last",
      1,
      JSON.stringify({ type: "agentMessage", text: "unrelated" }),
    );
  } finally {
    db.close();
  }
}

test("缺 rollout 时仅允许已发现祖先的明确关联授权，按两张历史表的独立页码读取后代且源文件不变", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = join(directory, "parent.jsonl");
  const raw = [
    { type: "session_meta", payload: { id: "root" } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "p" } },
    {
      type: "event_msg",
      payload: {
        type: "sub_agent_activity",
        agent_thread_id: "child",
        kind: "started",
        id: "one",
      },
    },
    {
      type: "event_msg",
      payload: {
        type: "sub_agent_activity",
        agent_thread_id: "child",
        kind: "completed",
        id: "subagent-completed-t51",
      },
    },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n");
  await writeFile(file, raw);
  const archived = join(home, "archived_sessions");
  await mkdir(archived);
  await writeFile(
    join(archived, "archived.jsonl"),
    JSON.stringify({
      type: "session_meta",
      payload: { id: "archived", parent_thread_id: "child" },
    }),
  );
  await writeFile(
    join(directory, "other.jsonl"),
    JSON.stringify({ type: "session_meta", payload: { id: "other" } }),
  );
  const history = join(home, "thread_history_1.sqlite");
  historyFixture(history);
  const original = await readFile(history);
  const state = join(home, "state_5.sqlite");
  const db = new DatabaseSync(state);
  db.exec(
    "CREATE TABLE threads (id TEXT PRIMARY KEY, parent_thread_id TEXT, source TEXT, archived INTEGER)",
  );
  const insert = db.prepare("INSERT INTO threads VALUES(?,?,?,?)");
  insert.run(
    "guard",
    "root",
    JSON.stringify({ subagent: { other: "guardian" } }),
    1,
  );
  insert.run(
    "bad",
    "root",
    JSON.stringify({
      subagent: { thread_spawn: { parent_thread_id: "different" } },
    }),
    0,
  );
  insert.run(
    "from-state",
    null,
    JSON.stringify({
      sub_agent: {
        thread_spawn: { parent_thread_id: "child", agent_role: "worker" },
      },
    }),
    0,
  );
  insert.run(
    "camel-source",
    null,
    JSON.stringify({
      subAgent: {
        thread_spawn: { parent_thread_id: "child", agent_role: "reviewer" },
      },
    }),
    0,
  );
  db.close();
  const stateBytes = await readFile(state);
  const server = createAppServer({ home, sqliteHome: home });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const sessions = await (await fetch(base + "/api/sessions")).json();
  const endpoint = (s) =>
    base + "/api/sessions/" + sessions.find((item) => item.sessionId === s).id;
  const win = await (await fetch(endpoint("root") + "?view=window")).json();
  const token = win.agentHistory.find((a) => a.threadId === "child").token;
  const get = (id, agentToken, params = {}) =>
    fetch(
      endpoint(id) +
        "?" +
        new URLSearchParams({ view: "history", agentToken, ...params }),
    );
  assert.equal((await get("root", token + "x")).status, 409);
  assert.equal((await get("other", token)).status, 409);
  assert.equal((await get("root", "other")).status, 409);
  assert.equal((await get("root", token, { historyPage: 2 })).status, 409);
  const requests = [];
  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, options) => {
    const target = new URL(url, base);
    requests.push(target);
    return fetchLocal(target, options);
  });
  const store = new AggregateStore({
    detail: win,
    sessions,
    rollout: win.rollout,
    timeline: projectRolloutLines(win.lines, {
      sessionId: win.id,
      revision: win.rollout.revision,
    }),
  });
  const ready = new Promise((resolve) =>
    store.subscribe(() => {
      if (!store.read().pending.length) resolve(store.read());
    }),
  );
  store.start();
  const { model, agents } = await ready;
  store.stop();
  const status = (id) => agents.find((s) => s.agent.threadId === id);
  assert.match(status("bad").error, /冲突/);
  assert.equal(status("bad").data, undefined);
  assert.equal(status("guard").agent.guardian, true);
  assert.equal(status("guard").agent.archived, true);
  assert.equal(status("from-state").agent.identity.role, "worker");
  assert.equal(status("camel-source").agent.identity.role, "reviewer");
  assert.equal(status("archived")?.agent.parentThreadId, "child");
  assert.equal(status("archived").agent.archived, true);
  assert.deepEqual([...model.graph.agents.keys()].sort(), [
    "archived",
    "bad",
    "camel-source",
    "child",
    "from-state",
    "guard",
    "nested",
    "root",
  ]);
  const child = status("child").data;
  assert.ok(child.supplementRevision);
  assert.deepEqual(
    child.sources
      .find((s) => s.database === "thread_history_1.sqlite")
      .tables.map((t) => t.rows.length),
    [51, 51],
  );
  assert.equal(requests.length, 8);
  assert.equal(
    requests
      .find((r) => r.searchParams.has("historyPage"))
      .searchParams.get("supplementRevision"),
    child.supplementRevision,
  );
  const nested = model.groups[0].rows.find(
    (r) => r.agent.threadId === "nested" && r.activity,
  );
  assert.ok(nested.delegationId);
  assert.match(
    nested.activity.events[0].entry.rawValue.item_json,
    /SQLite-only answer/,
  );
  assert.equal(await readFile(file, "utf8"), raw);
  assert.deepEqual(await readFile(history), original);
  assert.deepEqual(await readFile(state), stateBytes);
});
