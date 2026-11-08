import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";
import {
  sessions,
  longTimeline,
  jsonResponse,
  windowResponse,
  TestIntersectionObserver,
} from "./fixtures/session-tabs-ui-helpers.js";

test("sidebar selection opens a new mounted tab and restores each tab's reading position", async () => {
  TestIntersectionObserver.instances = [];
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    MouseEvent: window.MouseEvent,
    IntersectionObserver: TestIntersectionObserver,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  original.set("fetch", Object.getOwnPropertyDescriptor(globalThis, "fetch"));
  const detailRequests = new Map();
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost/");
    if (url.pathname === "/api/sessions") return jsonResponse(sessions);
    const sessionId = decodeURIComponent(url.pathname.split("/").at(-1));
    const session = sessions.find((item) => item.id === sessionId);
    if (session && url.searchParams.get("view") === "history") {
      return jsonResponse({
        supplement: [
          {
            database: "thread_history_1.sqlite",
            available: true,
            tables: [
              {
                table: "thread_items",
                rows: [],
                pagination: {
                  page: Number(url.searchParams.get("historyPage")),
                  totalRows: 100,
                  hasMore: true,
                },
              },
            ],
          },
        ],
      });
    }
    if (session && url.searchParams.get("view") === "window") {
      detailRequests.set(sessionId, (detailRequests.get(sessionId) || 0) + 1);
      return jsonResponse(
        windowResponse(session, longTimeline, [
          {
            database: "thread_history_1.sqlite",
            available: true,
            tables: [
              {
                table: "thread_items",
                rows: [],
                pagination: { page: 1, totalRows: 100, hasMore: true },
              },
            ],
          },
        ]),
      );
    }
    return { ok: false, status: 404 };
  };

  let vite;
  let root;
  try {
    vite = await createServer({
      configFile: new URL("../../vite.config.js", import.meta.url).pathname,
      server: { middlewareMode: true },
      appType: "custom",
      logLevel: "error",
    });
    const { SessionViewer } = await vite.ssrLoadModule("/src/main.tsx");
    const rootElement = window.document.createElement("div");
    window.document.body.append(rootElement);
    root = createRoot(rootElement);

    await act(async () => {
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(SessionViewer),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await act(async () =>
      rootElement
        .querySelectorAll(".session-group-toggle")
        .forEach((button) => button.click()),
    );
    await act(async () => {
      rootElement.querySelector('[aria-label="打开会话：Session A"]').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const firstPanel = rootElement.querySelector(
      '.session-tab-panels > [role="tabpanel"]',
    );
    assert.ok(firstPanel);
    assert.equal(
      rootElement.querySelectorAll('.session-tabs [role="tab"]').length,
      1,
    );
    assert.ok(
      rootElement.querySelectorAll(".session-list .session-item").length <= 100,
    );
    assert.ok(
      rootElement.querySelectorAll(".session-list .session-item").length > 0,
    );
    assert.ok(
      firstPanel
        .querySelector(".session-source-panel")
        .querySelectorAll(".event-card").length <= 100,
    );
    assert.ok(
      firstPanel
        .querySelector(".session-source-panel")
        .querySelectorAll(".event-card").length > 0,
    );
    const firstEvent = firstPanel.querySelector(".event-card");
    const timelineObserver = TestIntersectionObserver.instances.at(-1);
    assert.ok(timelineObserver);
    await act(async () =>
      timelineObserver.callback([
        { target: firstEvent, isIntersecting: true, intersectionRatio: 1 },
      ]),
    );
    const collapseFirstEvent = firstEvent.querySelector(
      '[aria-label="收起第 1 行 JSONL 对象"]',
    );
    assert.ok(collapseFirstEvent);
    await act(async () =>
      collapseFirstEvent.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      ),
    );
    assert.ok(
      firstEvent.querySelector(".event-body").classList.contains("collapsed"),
    );
    assert.equal(firstPanel.querySelector(".event-card"), firstEvent);
    assert.equal(TestIntersectionObserver.instances.at(-1), timelineObserver);
    assert.equal(
      timelineObserver.disconnectCount,
      0,
      "collapsing keeps the timeline observer connected",
    );
    // 收起触发的平滑滚动完成后再模拟用户的新滚动，避免旧动画覆盖测试位置。
    await act(
      async () =>
        new Promise((resolve) =>
          window.requestAnimationFrame(() =>
            window.requestAnimationFrame(resolve),
          ),
        ),
    );
    firstPanel.scrollTop = 420;
    const sidebar = rootElement.querySelector(".session-list");
    sidebar.scrollTop = 180;

    const secondSessionButton = rootElement.querySelector(
      '[aria-label="打开会话：Session B"]',
    );
    assert.ok(secondSessionButton);
    await act(async () => {
      secondSessionButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const panels = [
      ...rootElement.querySelectorAll(
        '.session-tab-panels > [role="tabpanel"]',
      ),
    ];
    assert.equal(panels.length, 2);
    assert.equal(panels[0].hidden, true);
    assert.equal(panels[0].scrollTop, 420);
    assert.ok(
      panels[1]
        .querySelector(".session-source-panel")
        .querySelectorAll(".event-card").length <= 100,
    );
    assert.ok(
      panels[1]
        .querySelector(".session-source-panel")
        .querySelectorAll(".event-card").length > 0,
    );
    assert.equal(panels[1].hidden, false);
    assert.equal(sidebar.scrollTop, 180);

    const panelIdentities = [...panels];
    const requestsAfterOpen = new Map(detailRequests);
    await act(async () => {
      secondSessionButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(
      rootElement.querySelectorAll(
        '.session-tab-panels > [role="tabpanel"]',
      )[1],
      panelIdentities[1],
    );
    assert.deepEqual(
      detailRequests,
      requestsAfterOpen,
      "repeatedly opening the active session starts no detail request",
    );

    const firstSessionButton = rootElement.querySelector(
      '[aria-label="打开会话：Session A"]',
    );
    const requestsBeforeBackgroundReuse = new Map(detailRequests);
    await act(async () => {
      firstSessionButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
      firstSessionButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(
      rootElement.querySelectorAll('.session-tab-panels > [role="tabpanel"]')
        .length,
      2,
    );
    assert.equal(
      [...rootElement.querySelectorAll('.session-tabs [role="tab"]')].filter(
        (tab) => tab.getAttribute("aria-selected") === "true",
      ).length,
      1,
    );
    assert.equal(
      [...rootElement.querySelectorAll('.session-tabs [role="tab"]')].find(
        (tab) => tab.getAttribute("aria-selected") === "true",
      )?.textContent,
      "Session A",
    );
    assert.equal(
      rootElement.querySelector('.session-tab-panels > [role="tabpanel"]'),
      panelIdentities[0],
    );
    assert.equal(panels[0].hidden, false);
    assert.equal(panels[0].scrollTop, 420);
    assert.ok(
      panels[0].querySelector(".event-body").classList.contains("collapsed"),
    );
    assert.equal(panels[1].hidden, true);
    assert.deepEqual(
      detailRequests,
      requestsBeforeBackgroundReuse,
      "repeatedly opening a background session starts no detail request",
    );

    const firstTab = [
      ...rootElement.querySelectorAll('.session-tabs [role="tab"]'),
    ].find((tab) => tab.textContent.includes("Session A"));
    const secondTab = [
      ...rootElement.querySelectorAll('.session-tabs [role="tab"]'),
    ].find((tab) => tab.textContent.includes("Session B"));
    assert.ok(firstTab && secondTab);
    await act(async () => {
      secondTab.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
    });
    assert.equal(panels[1].hidden, false);
    await act(async () =>
      firstTab.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
    );
    assert.equal(panels[0].hidden, false);
    assert.equal(panels[1].hidden, true);

    const closeSecondTab = rootElement.querySelector(
      '[aria-label="关闭会话标签：Session B"]',
    );
    const secondTimelineObserver = [...TestIntersectionObserver.instances]
      .reverse()
      .find((observer) => observer.options.root === panels[1]);
    assert.ok(secondTimelineObserver);
    await act(async () => {
      closeSecondTab.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
    });
    assert.equal(
      rootElement.querySelectorAll('.session-tab-panels > [role="tabpanel"]')
        .length,
      1,
    );
    assert.equal(
      rootElement
        .querySelector('.session-tabs [role="tab"]')
        .getAttribute("aria-selected"),
      "true",
    );
    assert.equal(
      rootElement.querySelector('.session-tab-panels > [role="tabpanel"]')
        .scrollTop,
      420,
    );
    assert.equal(
      secondTimelineObserver.disconnectCount,
      1,
      "backgrounding a tab disconnects its timeline observer before close",
    );

    const requestsBeforeReopen = detailRequests.get("session-b");
    await act(async () => {
      secondSessionButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const reopenedPanel = rootElement.querySelector(
      '.session-tab-panels > [role="tabpanel"]:not([hidden])',
    );
    assert.notEqual(
      reopenedPanel,
      panelIdentities[1],
      "reopening after close creates a fresh panel instance",
    );
    assert.ok(
      detailRequests.get("session-b") > requestsBeforeReopen,
      "reopening after close fetches fresh detail",
    );
    const activeTabClose = rootElement.querySelector(
      '[aria-label="关闭会话标签：Session B"]',
    );
    await act(async () => {
      activeTabClose.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
    });
    assert.equal(
      rootElement.querySelectorAll('.session-tab-panels > [role="tabpanel"]')
        .length,
      1,
    );
    assert.equal(
      rootElement.querySelector('.session-tabs [role="tab"]').textContent,
      "Session A",
    );
    assert.equal(
      rootElement.querySelector('.session-tab-panels > [role="tabpanel"]')
        .scrollTop,
      420,
    );

    const closeLastTab = rootElement.querySelector(
      '[aria-label="关闭会话标签：Session A"]',
    );
    await act(async () => {
      closeLastTab.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
    });
    assert.equal(
      rootElement.querySelectorAll('.session-tab-panels > [role="tabpanel"]')
        .length,
      0,
    );
    assert.match(
      rootElement.querySelector(".welcome h1").textContent,
      /选择一个会话/,
    );
  } finally {
    if (root) await act(async () => root.unmount());
    if (vite) await vite.close();
    window.happyDOM.abort();
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
