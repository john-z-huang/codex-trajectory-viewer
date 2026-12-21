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
    if (url.pathname === "/api/pinned-projects")
      return jsonResponse({
        pinnedProjects: [...new Set(sessions.map((s) => s.cwd))],
      });
    if (url.pathname === "/api/sessions") return jsonResponse(sessions);
    const sessionId = decodeURIComponent(url.pathname.split("/").at(-1));
    const session = sessions.find((item) => item.id === sessionId);

    if (session) {
      detailRequests.set(sessionId, (detailRequests.get(sessionId) || 0) + 1);
      return jsonResponse(windowResponse(session, longTimeline));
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

    assert.equal(firstPanel.querySelectorAll(".history-card").length, 120);
    const tabs = () => [
      ...rootElement.querySelectorAll('.session-tabs [role="tab"]'),
    ];
    const open = async (name) =>
      act(async () =>
        rootElement
          .querySelector('[aria-label="打开会话：Session ' + name + '"]')
          .click(),
      );
    const raw = firstPanel.querySelector(".history-card footer button");
    await act(async () => raw.click());
    firstPanel.scrollTop = 420;
    const sidebar = rootElement.querySelector(".session-list");
    sidebar.scrollTop = 180;
    await open("B");
    const second = rootElement.querySelector(
      ".session-tab-panel:not([hidden])",
    );
    assert.notEqual(second, firstPanel);
    assert.equal(sidebar.scrollTop, 180);
    assert.equal(tabs().length, 2);
    assert.equal(firstPanel.hidden, true);
    await open("A");
    assert.equal(firstPanel.hidden, false);
    assert.equal(firstPanel.scrollTop, 420);
    assert.equal(raw.getAttribute("aria-expanded"), "true");
    assert.equal(second.hidden, true);
    assert.equal(detailRequests.get("session-a"), 1);
    await act(async () => tabs()[1].click());
    assert.equal(second.hidden, false);
    await act(async () =>
      rootElement.querySelectorAll(".session-tab-close")[1].click(),
    );
    assert.equal(tabs().length, 1);
    assert.equal(firstPanel.hidden, false);
    await open("B");
    assert.equal(detailRequests.get("session-b"), 2);
    assert.notEqual(
      rootElement.querySelector(".session-tab-panel:not([hidden])"),
      second,
    );
    await act(async () =>
      rootElement.querySelectorAll(".session-tab-close")[1].click(),
    );
    await act(async () =>
      rootElement.querySelector(".session-tab-close").click(),
    );
    assert.equal(tabs().length, 0);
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
