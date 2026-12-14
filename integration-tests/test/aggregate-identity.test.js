import assert from "node:assert/strict";
import test from "node:test";
import { historyGrants } from "@codex-trajectory/server/server-dist/session-api/agent-history.js";
import { AggregateStore } from "@codex-trajectory/web/src/components/session-aggregate/store.ts";
import { linkSubagents } from "@codex-trajectory/server/server-dist/subagents.js";
import { projectRolloutLines } from "@codex-trajectory/web/src/lib/rollout.ts";

function project(rows) {
  const session = { id: "opaque-root", sessionId: "root" };
  const sessions = [session];
  const supplement = [
    {
      database: "thread_history_1.sqlite",
      available: true,
      tables: [{ table: "thread_items", available: true, rows }],
    },
  ];
  const grants = historyGrants({ session, sessions }, supplement);
  const detail = {
    ...session,
    supplement,
    supplementRevision: "sql",
    subagents: [],
    ...grants,
  };
  const snapshot = new AggregateStore({
    detail,
    sessions,
    timeline: [],
  }).read();
  return { grants, ...snapshot };
}

function row(name, fields, columns = {}) {
  return {
    thread_id: "root",
    turn_id: "turn",
    item_id: "item",
    call_id: "call",
    ...columns,
    item_json: JSON.stringify({
      type: "subAgentActivity",
      id: "event-" + name,
      kind: "started",
      agentThreadId: name,
      ...fields,
    }),
  };
}

test("SQLite 委派标识冲突不授予历史访问、不建边，保留警告及原始证据", () => {
  const bad = [
    row("child", { agent_thread_id: "another" }),
    row("thread", { threadId: "foreign" }),
    row("turn", { turnId: "foreign" }),
    row("item", { item_id: "foreign" }),
    row("call", { call_id: "foreign" }),
    row("two-aliases", { thread_id: "root", threadId: "foreign" }),
    row("missing-turn", { agent_thread_id: "another" }, { turn_id: null }),
    row(
      "alternate-turn",
      { turn_id: "foreign" },
      { turn_id: null, thread_turn_id: "turn" },
    ),
  ];
  const valid = row("valid", {
    agent_thread_id: "valid",
    threadId: "root",
    turnId: "turn",
    itemId: "item",
    callId: "call",
  });
  const { grants, model, pending, agents } = project([...bad, valid]);
  assert.deepEqual(
    grants.agentHistory.map((g) => g.threadId),
    ["valid"],
  );
  assert.deepEqual([...model.graph.agents.keys()], ["root", "valid"]);
  assert.deepEqual(
    pending.map((s) => s.agent.threadId),
    ["valid"],
  );
  const unassigned = model.groups.find((g) => !g.root).rows;
  assert.deepEqual(
    unassigned.map((r) => r.activity.events[0].entry.rawValue),
    bad,
  );
  const warnings = agents[0].warnings.filter((w) => w.includes("标识冲突"));
  assert.equal(warnings.length, bad.length);
  assert.equal(model.groups.find((g) => g.root).rows.length, 1);
});

test("子代理回报已知父线程保留协作证据，不形成反向委派或循环", () => {
  const root = { id: "opaque-root", sessionId: "root" };
  const worker = {
    id: "opaque-worker",
    sessionId: "worker",
    parentThreadId: "root",
  };
  const sessions = [root, worker];
  const subagents = linkSubagents(worker, sessions, [
    { threadId: "root", status: "interacted" },
  ]);
  assert.equal(subagents.length, 0);
  const events = [
    { type: "task_started", turn_id: "job" },
    {
      type: "item_completed",
      thread_id: "worker",
      turn_id: "job",
      item: {
        type: "SubAgentActivity",
        id: "reply",
        agent_thread_id: "root",
        kind: "interacted",
      },
    },
  ];
  const timeline = projectRolloutLines(
    events.map((payload, i) => ({
      lineNumber: i + 1,
      raw: JSON.stringify({ type: "event_msg", payload }),
    })),
    { revision: "v1", sessionId: worker.id },
  );
  const { model } = new AggregateStore({
    detail: { ...worker, subagents, supplement: [] },
    sessions,
    timeline,
    rollout: { revision: "v1", totalLines: 2 },
  }).read();
  assert.deepEqual([...model.graph.agents.keys()], ["worker"]);
  assert.equal(model.graph.rootSessionId, root.id);
  assert.deepEqual(model.graph.warnings, []);
  assert.equal(
    model.groups[0].rows[0].activity.events[0].facts.delegation.agentThreadId,
    "root",
  );
});
