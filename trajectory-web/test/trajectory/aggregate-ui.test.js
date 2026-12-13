import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { timelineFixture } from "../fixtures/timeline-ui.js";
import { projectRolloutLines } from "../../src/lib/rollout.ts";

function session(sessionId, parentThreadId) {
  return {
    id: "id-" + sessionId,
    sessionId,
    parentThreadId,
    title: sessionId,
    filename: "demo.jsonl",
    subagents: [],
    supplementRevision: "sql",
    supplement: [],
  };
}
function page(detail, revision = "v1") {
  const events = [
    {
      type: "task_started",
      turn_id: "t",
      turn_attribution: {
        parent_turn_id: detail.parentThreadId ? "t" : undefined,
      },
    },
    { type: "agent_message", message: revision + "-" + detail.sessionId },
  ];
  const lines = events.map((payload, i) => ({
    raw: JSON.stringify({ type: "event_msg", payload }),
    lineNumber: i + 1,
  }));
  return {
    ...detail,
    lines,
    rollout: {
      startLine: 1,
      endLine: 2,
      totalLines: 2,
      pageSize: 32,
      revision,
    },
  };
}
function props(children) {
  const detail = session("root");
  const { lines, rollout } = page(detail);
  return {
    detail,
    rollout,
    sessions: [detail, ...children],
    timeline: projectRolloutLines(lines, {
      revision: rollout.revision,
      sessionId: detail.id,
    }),
  };
}
const click = (element) => act(async () => element.click());
async function openAggregate(panel) {
  await click(panel.querySelectorAll(".session-source-tab")[3]);
  const deadline = Date.now() + 5000;
  while (!panel.querySelector(".session-aggregate")) {
    assert.ok(Date.now() < deadline, "聚合模块加载超时");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}
function mock(request) {
  globalThis.fetch = (input, { signal } = {}) => {
    const url = new URL(input, "http://localhost/");
    if (url.pathname === "/api/logs") return Promise.resolve(Response.json({}));
    return request(url.pathname.split("/").at(-1), url.searchParams, signal);
  };
}
test("百个子线程只在进入聚合时读取，取消后可继续，限制并发和挂载数量，失败单独重试", async (t) => {
  const { render, panel } = await timelineFixture(t, "SessionDetail");
  const children = Array.from({ length: 100 }, (_, i) =>
    session("child" + i, "root"),
  );
  const calls = [];
  let pending = 0,
    max = 0,
    blocked = true,
    aborted = 0;
  mock(async (id, query, signal) => {
    if (blocked)
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => {
          aborted++;
          reject(signal.reason);
        }),
      );
    calls.push(id);
    max = Math.max(max, ++pending);
    await Promise.resolve();
    pending--;
    if (id === "id-child2" && calls.indexOf(id) === calls.lastIndexOf(id))
      return Response.json({ error: "一次失败" }, { status: 503 });
    return Response.json(page(children.find((c) => c.id === id)));
  });
  await render(props(children));
  const tabs = panel.querySelectorAll(".session-source-tab");
  assert.equal(panel.querySelector(".session-aggregate"), null);
  assert.equal(calls.length, 0);
  await openAggregate(panel);
  await click(tabs[0]);
  assert.equal(aborted, 2);
  blocked = false;
  await click(tabs[3]);
  const status = () => panel.querySelector(".aggregate-summary").textContent;
  assert.match(status(), /100 \/ 101 个代理已读完/);
  assert.equal(max, 2);
  assert.equal(calls.length, 100);
  assert.equal(new Set(calls).size, 100);
  await click(panel.querySelector('[data-agent="child2"] button'));
  assert.equal(calls.length, 101);
  assert.equal(calls.at(-1), "id-child2");
  assert.match(status(), /101 \/ 101 个代理已读完 · 101 个活动/);
  const count = panel.querySelectorAll(".aggregate-card").length;
  assert.ok(count > 0 && count <= 60);
  await click(tabs[0]);
  await click(tabs[3]);
  assert.equal(calls.length, 101);
});
function history(page) {
  return [
    {
      database: "thread_history_1.sqlite",
      available: true,
      tables: [
        {
          table: "thread_turns",
          available: true,
          rows: [{ turn_id: "turn" + page }],
          pagination: { page, pageSize: 1, totalRows: 3, hasMore: page < 3 },
        },
      ],
    },
  ];
}
test("JSONL 版本过期保留首屏，SQLite 单独继续读完，刷新后重建子线程版本", async (t) => {
  const { render, panel } = await timelineFixture(t, "SessionDetail");
  const worker = session("worker", "root");
  const requests = [];
  let revision = "v1";
  mock(async (id, query) => {
    const view = query.get("view");
    requests.push([view, query.get("revision") ?? query.get("historyPage")]);
    if (view === "page")
      return Response.json({ code: "stale_revision" }, { status: 409 });
    if (view === "history")
      return Response.json({
        supplement: history(Number(query.get("historyPage"))),
      });
    const data = page(worker, revision);
    if (revision === "v1") {
      data.rollout.totalLines = 3;
      data.supplement = history(1);
    }
    return Response.json(data);
  });
  await render(props([worker]));
  await openAggregate(panel);
  assert.deepEqual(requests, [
    ["window", null],
    ["page", "v1"],
    ["history", "2"],
    ["history", "3"],
  ]);
  const content = () => panel.querySelector(".session-aggregate").textContent;
  assert.match(content(), /轮次 3 \/ 3/);
  assert.match(content(), /来源数据已变化/);
  assert.match(content(), /v1-worker/);
  revision = "v2";
  await render(props([worker]));
  assert.match(content(), /v2-worker/);
  assert.doesNotMatch(content(), /v1-worker|来源数据已变化/);
});
test("聚合轮次证据按 thread_turns 自己的页码打开单来源原始记录", async (t) => {
  const { render, panel, window } = await timelineFixture(t, "SessionDetail");
  const input = props([]);
  input.detail.supplement = history(1);
  let destination;
  const pages = [];
  input.onOpenSession = (id, target) => {
    assert.equal(id, input.detail.id);
    destination = target;
  };
  input.onLoadHistoryPage = (page) => pages.push(page);
  mock(async (id, query) =>
    Response.json({ supplement: history(Number(query.get("historyPage"))) }),
  );
  await render(input);
  await openAggregate(panel);
  const group = panel.querySelector('[data-root-turn="turn3"]');
  await click(group.querySelector("button:nth-of-type(2)"));
  await click(group.querySelector(".aggregate-evidence button"));
  assert.equal(destination.table, "thread_turns");
  assert.equal(destination.page, 3);
  await render({ ...input, destination });
  assert.deepEqual(pages, [3]);
  await render({
    ...input,
    destination,
    detail: { ...input.detail, supplement: history(3) },
  });
  assert.ok(
    window.document.activeElement.closest(
      '[data-table="thread_turns"] details[open]',
    ),
  );
});
