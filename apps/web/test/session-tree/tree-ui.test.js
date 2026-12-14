import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { Window } from "happy-dom";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";

function windowData(id, subagents = []) {
  return {
    id,
    sessionId: id,
    title: `${id}任务`,
    preview: "synthetic",
    cwd: "/synthetic",
    supplementRevision: `sql-${id}`,
    agent: null,
    subagents,
    supplement: [
      {
        database: "thread_history_1.sqlite",
        available: true,
        tables: [
          {
            table: "thread_items",
            available: true,
            rows: [
              {
                turn_id: `turn-${id}`,
                item_json: JSON.stringify({
                  type: "userMessage",
                  content: [{ type: "text", text: `${id} SQLite请求` }],
                }),
              },
              ...subagents
                .filter((agent) => agent.available)
                .flatMap((agent) => [
                  {
                    turn_id: `turn-${id}`,
                    item_json: JSON.stringify({
                      type: "subAgentActivity",
                      id: `start-${agent.threadId}`,
                      kind: "started",
                      agentThreadId: agent.threadId,
                    }),
                  },
                  {
                    turn_id: `turn-${id}`,
                    item_json: JSON.stringify({
                      type: "subAgentActivity",
                      id: `subagent-completed-turn-${agent.threadId}`,
                      kind: "completed",
                      agentThreadId: agent.threadId,
                    }),
                  },
                ]),
            ],
          },
        ],
      },
    ],
    rollout: {
      revision: `revision-${id}`,
      totalLines: 2,
      startLine: 1,
      endLine: 2,
      pageSize: 32,
    },
    lines: [
      {
        lineNumber: 1,
        raw: JSON.stringify({
          type: "turn_context",
          payload: { turn_id: `turn-${id}` },
        }),
      },
      {
        lineNumber: 2,
        raw: JSON.stringify({
          type: "event_msg",
          payload: { type: "agent_message", message: `${id} JSONL答复` },
        }),
      },
    ],
  };
}
function childLink(id) {
  return {
    ...windowData(id),
    threadId: id,
    available: true,
    activityStatus: "completed",
    reason: null,
  };
}

function pageFor(session, params) {
  const startLine = Number(params.get("line"));
  const endLine = Math.min(
    Math.ceil(startLine / 32) * 32,
    session.rollout.totalLines,
  );
  return {
    rollout: { ...session.rollout, startLine, endLine },
    lines: session.lines.slice(startLine - 1, endLine),
  };
}

async function setup(t, windows, delays = {}) {
  const window = new Window({ url: "http://localhost/" });
  const saved = new Map();
  const calls = [];
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    MouseEvent: window.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (input, options) => {
      const url = new URL(String(input), "http://localhost");
      const id = decodeURIComponent(url.pathname.split("/").at(-1));
      const view = url.searchParams.get("view");
      calls.push({ id, view });
      if (delays.observe)
        delays.observe(id, view, options.signal, url.searchParams);
      if (delays.wait) await delays.wait(id, view);
      assert.ok(windows[id], `unexpected session ${id}`);
      return new Response(
        JSON.stringify(
          view === "window"
            ? windows[id]
            : pageFor(windows[id], url.searchParams),
        ),
        { status: 200 },
      );
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
  const vite = await createServer({
    root: new URL("../../", import.meta.url).pathname,
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "error",
  });
  const { SessionTree } = await vite.ssrLoadModule(
    "/src/components/session-tree/index.ts",
  );
  const host = window.document.createElement("div");
  window.document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    await vite.close();
    window.happyDOM.abort();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const render = async (active) =>
    act(async () => {
      root.render(
        React.createElement(SessionTree, {
          detail: windows.root,
          rollout: windows.root.rollout,
          active,
          onOpenSession: delays.onOpenSession,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const settle = async () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  return { host, calls, render, settle, window };
}

test("展开继承片段时裁掉同页旧分支，不带入旧 SQLite，原文和旧分支跳转分别使用基准版本", async (t) => {
  const root = windowData("root");
  const base = windowData("base");
  root.supplement[0].tables[0].rows.push({
    turn_id: "old-sql",
    item_json: JSON.stringify({ type: "agentMessage", text: "未确认的旧答复" }),
  });
  base.lines.push({
    lineNumber: 3,
    raw: JSON.stringify({
      type: "event_msg",
      payload: { type: "user_message", message: "舍弃的旧请求" },
    }),
  });
  base.rollout.totalLines = base.rollout.endLine = 3;
  root.treeHistory = {
    prefixes: [
      {
        source: {
          id: "base",
          sessionId: "base",
          title: "历史来源",
          filename: "base.jsonl",
          archived: true,
        },
        rollout: base.rollout,
        lineLimit: 2,
        endByteOffset: 200,
      },
    ],
    warning: "未发现更早的基准",
  };
  const opened = [];
  const windows = { root, base };
  const view = await setup(t, windows, {
    onOpenSession: (...args) => opened.push(args),
  });
  await view.render(true);
  await view.settle();
  assert.ok(!view.calls.some((call) => call.id === "base"));
  assert.match(view.host.textContent, /继承历史不完整/);
  const unmatched = view.host.querySelector('[data-turn-id="old-sql"]');
  assert.match(
    unmatched.closest(".task-tree-history").textContent,
    /SQLite 补充轮次/,
  );
  assert.equal(unmatched.closest(".task-tree-history").open, false);
  await act(async () => view.host.querySelector(".task-tree-expand").click());
  await view.settle();
  const branch = view.host.querySelector('[data-history-id="base"]');
  assert.match(branch.textContent, /base JSONL答复/);
  assert.match(branch.textContent, /2 \/ 2 行/);
  assert.doesNotMatch(branch.textContent, /舍弃的旧请求|base SQLite请求/);
  assert.deepEqual(
    view.calls.filter((call) => call.id === "base"),
    [{ id: "base", view: "page" }],
  );
  await act(async () =>
    branch.querySelector('[data-tree-kind="answer"] > button').click(),
  );
  const inspector = view.host.querySelector(".task-tree-inspector");
  assert.match(inspector.textContent, /继承历史 · base.jsonl/);
  assert.match(inspector.textContent, /base JSONL答复/);
  await act(async () => branch.querySelector("p > button").click());
  assert.deepEqual(opened, [
    ["base", { source: "jsonl", position: 3, revision: "revision-base" }],
  ]);
  windows.root = { ...root, treeHistory: undefined };
  await view.render(true);
  assert.ok(!inspector.isConnected);
  assert.equal(
    view.host.querySelector(".task-tree-expand").getAttribute("aria-pressed"),
    "true",
  );
});

test("会话树按需读取双来源，展开递归子任务，折叠恢复不重复读取窗口", async (t) => {
  const windows = {
    root: windowData("root", [childLink("child")]),
    child: windowData("child"),
  };
  const view = await setup(t, windows);
  await view.render(false);
  assert.equal(view.calls.length, 0);
  await view.render(true);
  await view.settle();
  assert.ok(view.host.querySelector('[data-turn-id="turn-root"]'));
  assert.equal(view.calls.filter((call) => call.id === "child").length, 0);
  const branch = view.host.querySelector(
    '[data-tree-thread="child"] > details',
  );
  await act(async () => {
    branch.open = true;
    branch.dispatchEvent(new view.window.Event("toggle"));
  });
  await view.settle();
  await view.settle();
  assert.ok(
    view.host.querySelector(
      '[data-tree-session="child"] [data-turn-id="turn-child"]',
    ),
  );
  const answer = view.host.querySelector(
    '[data-tree-session="child"] [data-tree-kind="answer"] > .task-node-evidence',
  );
  await act(async () => answer.click());
  assert.match(
    view.host.querySelector(".task-tree-inspector").textContent,
    /child JSONL答复/,
  );
  assert.deepEqual(
    [...view.host.querySelectorAll(".task-tree-selection-path li")].map(
      (node) => node.textContent,
    ),
    ["root任务", "第 1 轮", "子代理活动", "child任务", "第 1 轮", "助手答复"],
  );
  const request = view.host.querySelector(
    '[data-tree-session="child"] [data-tree-kind="request"] > .task-node-evidence',
  );
  await act(async () => request.click());
  assert.ok(
    view.host.querySelector(
      '.task-tree-inspector .evidence-event[data-source="sqlite"]',
    ),
  );
  await act(async () => {
    branch.open = false;
    branch.dispatchEvent(new view.window.Event("toggle"));
  });
  await act(async () => {
    branch.open = true;
    branch.dispatchEvent(new view.window.Event("toggle"));
  });
  await view.settle();
  assert.equal(
    view.calls.filter((call) => call.id === "child" && call.view === "window")
      .length,
    1,
  );
  windows.root = windowData("root", [childLink("child")]);
  windows.child.rollout.revision = "revision-child-refreshed";
  windows.child.lines[1].raw = JSON.stringify({
    type: "event_msg",
    payload: { type: "agent_message", message: "刷新后的子任务答复" },
  });
  await view.render(true);
  await view.settle();
  await view.settle();
  assert.equal(
    view.calls.filter((call) => call.id === "child" && call.view === "window")
      .length,
    2,
  );
  const refreshed = view.host.querySelector(
    '[data-tree-session="child"] [data-tree-kind="answer"] > .task-node-evidence',
  );
  await act(async () => refreshed.click());
  assert.match(
    view.host.querySelector(".task-tree-inspector").textContent,
    /刷新后的子任务答复/,
  );
});

function appendRecords(session, records) {
  const lines = [...session.lines];
  for (const record of records)
    lines.push({ lineNumber: lines.length + 1, raw: JSON.stringify(record) });
  return {
    ...session,
    lines,
    rollout: {
      ...session.rollout,
      totalLines: lines.length,
      revision: session.rollout.revision + "-next",
      continuation: {
        revision: session.rollout.revision,
        recheckLastLine: false,
      },
    },
  };
}

test("刷新已展开的整棵树时保留旧轮次和子任务，从未读行自动补到最后一批", async (t) => {
  const windows = {
    root: windowData("root", [childLink("child")]),
    child: windowData("child"),
  };
  const requests = [];
  const view = await setup(t, windows, {
    observe: (id, view, _signal, params) => requests.push({ id, view, params }),
  });
  await view.render(true);
  const button = view.host.querySelector(".task-tree-expand");
  await act(async () => button.click());
  await view.settle();
  await view.settle();
  const rootTurn = view.host.querySelector('[data-turn-id="turn-root"]');
  const childTurn = view.host.querySelector('[data-turn-id="turn-child"]');
  assert.ok(childTurn);
  requests.length = 0;
  const reply = (message) => ({
    type: "event_msg",
    payload: { type: "agent_message", message },
  });
  windows.root = appendRecords(windows.root, [
    ...Array(257).fill({ type: "event_msg", payload: { type: "token_count" } }),
    { type: "turn_context", payload: { turn_id: "new-turn" } },
    reply("追加轮次的答复"),
  ]);
  windows.child = appendRecords(windows.child, [reply("子任务追加")]);
  await view.render(true);
  await view.settle();
  await view.settle();
  assert.ok(
    button.isConnected && rootTurn.isConnected && childTurn.isConnected,
  );
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.match(view.host.textContent, /261 \/ 261 行/);
  assert.match(
    view.host.querySelector('[data-turn-id="new-turn"]').textContent,
    /追加轮次的答复/,
  );
  assert.match(childTurn.textContent, /子任务追加/);
  const pages = requests.filter((r) => r.view === "page");
  assert.ok(pages.every((r) => r.params.get("exact") === "1"));
  assert.deepEqual(
    pages
      .filter((r) => r.id === "root")
      .map((r) => Number(r.params.get("line"))),
    [3, 33, 65, 97, 129, 161, 193, 225, 257],
  );
  assert.deepEqual(
    pages.filter((r) => r.id === "child").map((r) => r.params.get("line")),
    ["3"],
  );
  assert.equal(
    requests.find((r) => r.view === "window").params.get("previousRevision"),
    "revision-child",
  );

  requests.length = 0;
  windows.root = { ...windows.root };
  await view.render(true);
  await view.settle();
  assert.deepEqual(
    requests.map((r) => r.view),
    ["window"],
  );
  assert.ok(childTurn.isConnected);
});

test("循环和缺失子任务可读降级，不发起任意会话请求", async (t) => {
  const windows = {
    root: windowData("root", [
      childLink("root"),
      {
        threadId: "missing",
        available: false,
        agent: null,
        reason: "合成缺失轨迹",
        activityStatus: null,
      },
    ]),
  };
  const view = await setup(t, windows);
  await view.render(true);
  await view.settle();
  for (const id of ["root", "missing"]) {
    const details = view.host.querySelector(
      `[data-tree-thread="${id}"] > details`,
    );
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new view.window.Event("toggle"));
    });
  }
  assert.match(view.host.textContent, /循环关联/);
  assert.match(view.host.textContent, /合成缺失轨迹/);
  assert.equal(view.calls.filter((call) => call.view === "window").length, 0);
});

test("整棵树模式递归展开并读取子任务与孙任务，节点保留独立会话来源", async (t) => {
  const windows = {
    root: windowData("root", [childLink("child")]),
    child: windowData("child", [childLink("grandchild")]),
    grandchild: windowData("grandchild"),
  };
  const view = await setup(t, windows);
  await view.render(true);
  await view.settle();
  const button = view.host.querySelector(".task-tree-expand");
  await act(async () => button.click());
  await view.settle();
  await view.settle();
  await view.settle();
  assert.ok(
    view.host.querySelector(
      '[data-tree-session="child"] [data-tree-session="grandchild"] [data-turn-id="turn-grandchild"]',
    ),
  );
  assert.equal(view.calls.filter((call) => call.view === "window").length, 2);
  await act(async () => button.click());
  assert.equal(button.getAttribute("aria-pressed"), "false");
});

test("补齐父轮次后移动孙任务节点，不取消或重复其在途窗口请求", async (t) => {
  const windows = {
    root: windowData("root", [childLink("child")]),
    child: windowData("child", [childLink("grandchild")]),
    grandchild: windowData("grandchild"),
  };
  windows.child.supplement[0].tables[0].rows.push({
    turn_id: "turn-child",
    item_json: JSON.stringify({
      type: "subAgentActivity",
      kind: "started",
      agentThreadId: "grandchild",
      agentPath: "/root/grandchild",
    }),
  });
  const aborted = [];
  const view = await setup(t, windows, {
    observe: (id, source, signal) =>
      signal.addEventListener("abort", () => aborted.push(`${id}:${source}`)),
    wait: async (id, source) => {
      if (id === "grandchild" && source === "window")
        await new Promise((resolve) => setTimeout(resolve, 160));
      if (id === "child" && source === "page")
        await new Promise((resolve) => setTimeout(resolve, 70));
    },
  });
  await view.render(true);
  await view.settle();
  await act(async () => view.host.querySelector(".task-tree-expand").click());
  for (let count = 0; count < 8; count += 1) await view.settle();
  assert.ok(
    view.host.querySelector(
      '[data-tree-session="grandchild"] [data-turn-id="turn-grandchild"]',
    ),
  );
  assert.equal(
    view.calls.filter(
      (call) => call.id === "grandchild" && call.view === "window",
    ).length,
    1,
  );
  assert.deepEqual(aborted, []);
  const childBranch = view.host.querySelector(
    '[data-tree-thread="grandchild"]',
  );
  assert.equal(
    childBranch
      .closest('[data-tree-kind="activity"]')
      ?.getAttribute("data-tree-kind"),
    "activity",
  );
});

test("会话树直接阅读 Markdown、复制原文，证据按需打开并通过 Escape 把焦点还给触发按钮", async (t) => {
  const root = windowData("root");
  const message = "**合成答复**\n\n[示例](javascript:alert(1))";
  root.lines[1].raw = JSON.stringify({
    type: "event_msg",
    payload: { type: "agent_message", message },
  });
  const view = await setup(t, { root });
  const copies = [];
  Object.defineProperty(view.window.navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => copies.push(text) },
  });
  await view.render(true);
  await view.settle();
  const answer = view.host.querySelector('[data-tree-kind="answer"]');
  assert.equal(
    answer.querySelector(".markdown-body strong").textContent,
    "合成答复",
  );
  assert.equal(answer.querySelector('a[href^="javascript:"]'), null);
  assert.equal(view.host.querySelector(".task-tree-inspector"), null);
  await act(async () => answer.querySelector(".tree-copy").click());
  assert.deepEqual(copies, [message]);
  assert.match(answer.textContent, /已复制/);
  const trigger = answer.querySelector(".task-node-evidence");
  await act(async () => trigger.click());
  const close = view.host.querySelector(".tree-inspector-bar button");
  assert.equal(view.window.document.activeElement === close, true);
  await act(async () =>
    close.dispatchEvent(
      new view.window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
      }),
    ),
  );
  assert.equal(view.host.querySelector(".task-tree-inspector"), null);
  assert.equal(view.window.document.activeElement === trigger, true);
});

test("超长轮次保留首尾并按需补齐中段，来源版本变化清除旧证据", async (t) => {
  const root = windowData("root");
  const windows = { root };
  const items = root.supplement[0].tables[0].rows;
  for (let index = 0; index < 205; index++) {
    items.push({
      turn_id: "turn-root",
      item_json: JSON.stringify({
        type: "agentMessage",
        id: "entry-" + index,
        text: "合成段落 " + index,
      }),
    });
  }
  const view = await setup(t, windows);
  await view.render(true);
  await view.settle();
  const list = view.host.querySelector(".tree-conversation");
  assert.equal(list.querySelectorAll(".tree-message").length, 200);
  assert.match(list.textContent, /合成段落 0/);
  assert.match(list.textContent, /合成段落 204/);
  assert.doesNotMatch(list.textContent, /合成段落 152/);
  await act(async () => list.querySelector(".task-tree-more").click());
  assert.match(list.textContent, /合成段落 152/);
  await act(async () => list.querySelector(".task-node-evidence").click());
  assert.ok(view.host.querySelector(".task-tree-inspector"));
  windows.root = windowData("root");
  windows.root.supplementRevision = "new-sql";
  await view.render(true);
  await view.settle();
  assert.equal(view.host.querySelector(".task-tree-inspector"), null);
  assert.doesNotMatch(view.host.textContent, /合成段落 204/);
});
