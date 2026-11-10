import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { createServer } from "vite";

function activity(agentPath) {
  return {
    type: "subAgentActivity",
    id: "activity-copy-id",
    kind: "completed",
    agentThreadId: "child-copy-thread",
    agentPath,
    model: "synthetic-model<script>window.__activityExecuted=true</script>",
    reasoningEffort: "**high**",
  };
}

async function setup() {
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  const copied = [];
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text) => {
        copied.push(text);
      },
    },
  });
  for (const [key, value] of Object.entries({
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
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
  const { browserLogger } = await vite.ssrLoadModule("/src/lib/logger.ts");
  const previousLog = browserLogger.log;
  browserLogger.log = () => false;
  const host = window.document.createElement("section");
  host.className = "session-tab-panel";
  Object.defineProperty(host, "clientHeight", { value: 20000 });
  host.getBoundingClientRect = () => ({ top: 0, bottom: 20000, height: 20000 });
  host.scrollTo = () => {};
  window.document.body.append(host);
  const root = createRoot(host);
  const click = async (node) =>
    act(async () => {
      assert.ok(node);
      node.click();
      await new Promise((resolve) => setImmediate(resolve));
    });
  return {
    host,
    window,
    copied,
    click,
    card: () => host.querySelector(".sqlite-conversation .event-card"),
    render: async (payload) =>
      act(async () => {
        root.render(
          React.createElement(SqliteSupplement, {
            sources: [
              {
                database: "thread_history_1.sqlite",
                available: true,
                tables: [
                  {
                    table: "thread_items",
                    available: true,
                    rows: [
                      {
                        item_id: "raw-row-secret",
                        turn_id: "copy-turn",
                        item_json: JSON.stringify(payload),
                      },
                    ],
                    pagination: {
                      page: 1,
                      pageSize: 1,
                      totalRows: 1,
                      hasMore: false,
                    },
                  },
                ],
              },
            ],
            active: true,
            revision: "copy-revision",
          }),
        );
        await new Promise((resolve) => setImmediate(resolve));
      }),
    cleanup: async () => {
      await act(async () => root.unmount());
      browserLogger.log = previousLog;
      await vite.close();
      window.happyDOM.abort();
      for (const [key, descriptor] of original) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}

function assertCopiedActivity(text, payload) {
  assert.match(text, /已完成/);
  for (const key of [
    "id",
    "agentPath",
    "agentThreadId",
    "model",
    "reasoningEffort",
  ])
    assert.ok(text.includes(payload[key]), `clipboard preserves ${key}`);
  assert.doesNotMatch(text, /raw-row-secret|原始 JSON|复制对话/);
}

test("子代理活动专属卡片实际复制完整活动正文，HTML 和 Markdown 字面量保持纯文本", async () => {
  const ui = await setup();
  const payload = activity("0/copy-child");
  try {
    await ui.render(payload);
    assert.ok(ui.card().querySelector(".subagent-activity"));
    assert.equal(ui.card().querySelector("script, img, .markdown-body"), null);
    await ui.click(ui.card().querySelector('[aria-label="复制对话"]'));
    assert.equal(ui.copied.length, 1);
    assertCopiedActivity(ui.copied[0], payload);
    assert.equal(ui.window.__activityExecuted, undefined);
    assert.equal(ui.window.document.querySelector("script"), null);
    assert.equal(
      ui.card().querySelector(".event-copy-status").textContent,
      "已复制",
    );
  } finally {
    await ui.cleanup();
  }
});

test("超过16KiB的子代理路径使用正文分段回退，翻页和完整复制均保留全部路径", async () => {
  const ui = await setup();
  const longPath = `LONG_PATH_START/${"segment/".repeat(3000)}LONG_PATH_TAIL`;
  const payload = activity(longPath);
  try {
    await ui.render(payload);
    assert.equal(ui.card().querySelector(".subagent-activity"), null);
    const fragment = () => ui.card().querySelector(".event-text-fragment");
    assert.ok(fragment().textContent.length <= 16385);
    assert.equal(fragment().textContent.includes("LONG_PATH_TAIL"), false);
    const parts = [fragment().textContent];
    const next = () =>
      ui.card().querySelector('.event-content [aria-label="查看下一段"]');
    for (let page = 0; page < 32 && !next().disabled; page += 1) {
      await ui.click(next());
      assert.ok(fragment().textContent.length <= 16385);
      parts.push(fragment().textContent);
    }
    assert.equal(next().disabled, true);
    assert.ok(parts.join("").includes(longPath));
    await ui.click(ui.card().querySelector('[aria-label="复制对话"]'));
    assert.equal(ui.copied.length, 1);
    assertCopiedActivity(ui.copied[0], payload);
    assert.equal(ui.window.__activityExecuted, undefined);
    assert.equal(ui.window.document.querySelector("script"), null);
  } finally {
    await ui.cleanup();
  }
});
