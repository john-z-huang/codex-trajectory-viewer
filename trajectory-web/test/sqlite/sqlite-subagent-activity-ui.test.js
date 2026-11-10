import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { createServer } from "vite";

const activities = [
  ["started", "已启动"],
  ["interacted", "交互"],
  ["interrupted", "已中断"],
  ["completed", "已完成"],
];

function activityRow(kind, index) {
  return {
    item_id: `row-${kind}`,
    turn_id: "synthetic-turn",
    created_at_ms: 1_800_000_000_000 + index,
    item_json: JSON.stringify({
      type: "subAgentActivity",
      id: `activity-${kind}`,
      kind,
      agentThreadId: `child-thread-${kind}`,
      agentPath: `0/${index + 1}`,
      model: "synthetic-model<script>unsafe</script>",
      reasoningEffort: "**high**",
    }),
  };
}

function fixture() {
  const rows = activities.map(([kind], index) => activityRow(kind, index));
  rows.push({
    item_id: "row-user",
    turn_id: "synthetic-turn",
    item_json: JSON.stringify({
      type: "userMessage",
      content: [{ type: "text", text: "保留的用户消息" }],
    }),
  });
  return [
    {
      database: "thread_history_1.sqlite",
      available: true,
      tables: [
        {
          table: "thread_items",
          available: true,
          rows,
          pagination: { page: 1, pageSize: 5, totalRows: 5, hasMore: false },
        },
      ],
    },
  ];
}

async function setup() {
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  const raw = JSON.stringify({
    type: "turn_context",
    timestamp: "2027-01-15T08:00:00Z",
    payload: { turn_id: "synthetic-turn" },
  });
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        rollout: {
          revision: "jsonl-one",
          totalLines: 1,
          startLine: 1,
          endLine: 1,
          pageSize: 32,
        },
        lines: [
          { lineNumber: 1, raw, byteLength: raw.length, oversized: false },
        ],
      }),
    }),
  };
  for (const [key, value] of Object.entries(globals)) {
    original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  const vite = await createServer({
    root: new URL("../../", import.meta.url).pathname,
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    logLevel: "error",
  });
  const { SqliteSupplement } = await vite.ssrLoadModule(
    "/src/components/sqlite/index.ts",
  );
  const { SessionTree } = await vite.ssrLoadModule(
    "/src/components/session-tree/index.ts",
  );
  const host = window.document.createElement("section");
  host.className = "session-tab-panel";
  Object.defineProperty(host, "clientHeight", { value: 20000 });
  host.getBoundingClientRect = () => ({ top: 0, bottom: 20000, height: 20000 });
  host.scrollTo = () => {};
  window.document.body.append(host);
  const root = createRoot(host);
  return {
    host,
    SqliteSupplement,
    SessionTree,
    render: async (Component, props) =>
      act(async () => {
        root.render(React.createElement(Component, props));
        await new Promise((resolve) => setImmediate(resolve));
      }),
    click: async (node) =>
      act(async () => {
        assert.ok(node);
        node.click();
        await new Promise((resolve) => setImmediate(resolve));
      }),
    cleanup: async () => {
      await act(async () => root.unmount());
      await vite.close();
      window.happyDOM.abort();
      for (const [key, descriptor] of original) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}

function assertActivityContent(card, index) {
  const [kind, label] = activities[index];
  const activity = card.querySelector(".subagent-activity");
  assert.ok(activity);
  assert.equal(activity.dataset.activityKind, kind);
  assert.equal(
    activity.querySelector(".subagent-activity-label").textContent,
    label,
  );
  assert.ok(
    activity
      .querySelector(".subagent-activity-id")
      .textContent.includes(`activity-${kind}`),
  );
  assert.ok(
    activity
      .querySelector(".subagent-activity-thread")
      .textContent.includes(`child-thread-${kind}`),
  );
  assert.ok(
    activity
      .querySelector(".subagent-activity-path")
      .textContent.includes(`0/${index + 1}`),
  );
  assert.ok(
    activity
      .querySelector(".subagent-activity-model")
      .textContent.includes("synthetic-model<script>unsafe</script>"),
  );
  assert.ok(
    activity
      .querySelector(".subagent-activity-effort")
      .textContent.includes("**high**"),
  );
  assert.equal(activity.querySelector("script, img, a"), null);
  assert.equal(card.querySelector(".sqlite-history-fields, dl"), null);
  assert.equal(card.querySelector("pre"), null);
  assert.equal(card.textContent.includes('"item_json"'), false);
}

test("SQLite 子代理活动使用专属纯文本正文，独立类型筛选隐藏及恢复", async () => {
  const ui = await setup();
  try {
    await ui.render(ui.SqliteSupplement, {
      sources: fixture(),
      active: true,
      revision: "sqlite-one",
    });
    const cards = () =>
      [...ui.host.querySelectorAll(".event-card")].filter(
        (card) =>
          card.querySelector(".event-title").textContent === "子代理活动",
      );
    assert.equal(cards().length, 4);
    cards().forEach(assertActivityContent);
    const user = [...ui.host.querySelectorAll(".event-card")].find(
      (card) => card.querySelector(".event-title").textContent === "用户消息",
    );
    assert.match(
      user.querySelector(".sqlite-history-fields").textContent,
      /item_id.*row-user/s,
    );
    const filter = [
      ...ui.host.querySelectorAll(".conversation-type-filter label"),
    ]
      .find((label) => label.textContent === "子代理活动")
      .querySelector("input");
    await ui.click(filter);
    assert.equal(cards().length, 0);
    assert.match(ui.host.textContent, /保留的用户消息/);
    await ui.click(filter);
    assert.equal(cards().length, 4);
    const summary = [...cards()[0].querySelectorAll("summary")].find(
      (node) => node.textContent === "原始 JSON",
    );
    await ui.click(summary);
    assert.match(summary.parentElement.textContent, /"item_json"/);
    assert.match(summary.parentElement.textContent, /subAgentActivity/);
    assert.match(summary.parentElement.textContent, /activity-started/);
  } finally {
    await ui.cleanup();
  }
});

test("会话树保留各类 SQLite 子代理活动，证据原文按需展开", async () => {
  const ui = await setup();
  try {
    await ui.render(ui.SessionTree, {
      detail: {
        id: "synthetic-session",
        sessionId: "synthetic-thread",
        supplementRevision: "sqlite-one",
        supplement: fixture(),
      },
      rollout: { revision: "jsonl-one", totalLines: 1 },
      active: true,
    });
    const turn = ui.host.querySelector('[data-turn-id="synthetic-turn"]');
    assert.ok(turn);
    const buttons = [
      ...turn.querySelectorAll('[data-tree-kind="activity"] > button'),
    ];
    assert.equal(buttons.length, 4);
    for (const [index, button] of buttons.entries()) {
      await ui.click(button);
      assertActivityContent(
        ui.host.querySelector(".task-tree-inspector .evidence-event"),
        index,
      );
    }
    await ui.click(turn.querySelector('[data-tree-kind="request"] > button'));
    const user = [
      ...ui.host.querySelectorAll(
        '.task-tree-inspector .evidence-event[data-source="sqlite"]',
      ),
    ].find(
      (card) => card.querySelector("summary strong").textContent === "用户消息",
    );
    assert.match(
      user.querySelector(".sqlite-history-fields").textContent,
      /item_id.*row-user/s,
    );
    await ui.click(buttons[0]);
    const card = ui.host.querySelector(".task-tree-inspector .evidence-event");
    const summary = [...card.querySelectorAll("summary")].find(
      (node) => node.textContent === "原始 JSON",
    );
    await ui.click(summary);
    assert.match(summary.parentElement.textContent, /"item_json"/);
    assert.match(summary.parentElement.textContent, /subAgentActivity/);
    assert.match(summary.parentElement.textContent, /agentThreadId/);
  } finally {
    await ui.cleanup();
  }
});
