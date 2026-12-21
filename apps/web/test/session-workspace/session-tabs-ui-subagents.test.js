import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";
import {
  jsonResponse,
  windowResponse,
} from "./fixtures/session-tabs-ui-helpers.js";

test("父会话中的子代理入口打开独立标签并呈现子代理身份和完整时间线", async () => {
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    MouseEvent: window.MouseEvent,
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
  const sessions = [
    {
      id: "parent-file",
      sessionId: "parent-id",
      title: "Parent session",
      preview: "Parent",
      cwd: "/project",
      timestamp: "2026-10-15T00:00:00Z",
    },
    {
      id: "child-file",
      sessionId: "child-id",
      title: "Research child",
      preview: "Child",
      cwd: "/project",
      timestamp: "2026-10-15T00:01:00Z",
      source: JSON.stringify({
        subagent: {
          thread_spawn: {
            parent_thread_id: "parent-id",
            agent_path: "/root/research/worker",
            agent_role: "explorer",
          },
        },
      }),
    },
    {
      id: "guardian-file",
      sessionId: "guardian-id",
      threadId: "guardian-id",
      parentThreadId: "parent-id",
      guardian: true,
      agent: null,
      title: "Guardian review",
      cwd: "/other",
      timestamp: "2026-10-15T00:02:00Z",
    },
  ];
  let childDetailRequests = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost/");
    if (url.pathname === "/api/pinned-projects")
      return jsonResponse({ pinnedProjects: ["/project", "/other"] });
    if (url.pathname === "/api/sessions") return jsonResponse(sessions);
    const id = decodeURIComponent(url.pathname.split("/").at(-1));

    if (id === "parent-file") return jsonResponse(windowResponse(sessions[0]));
    if (id === "guardian-file")
      return jsonResponse(windowResponse(sessions[2], "guardian only record"));
    if (id === "child-file") {
      childDetailRequests++;
      return jsonResponse(
        windowResponse(
          {
            ...sessions[1],
            agent: {
              parentThreadId: "parent-id",
              agentPath: "/root/research/worker",
              role: "explorer",
            },
          },
          "child only record",
        ),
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
      root.render(React.createElement(SessionViewer));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(
      rootElement.querySelectorAll(".session-item").length,
      0,
      "激活父会话时聚合项仍默认收起",
    );
    await act(async () => rootElement.querySelector(".session-toggle").click());
    assert.equal(
      rootElement.querySelectorAll(".session-group-toggle").length,
      1,
    );
    assert.equal(rootElement.querySelectorAll(".session-item").length, 3);
    await act(async () => {
      rootElement
        .querySelector('[aria-label="打开会话：Parent session"]')
        .click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const childSessionRow = [
      ...rootElement.querySelectorAll(".session-item"),
    ].find((item) => item.textContent.includes("research/worker"));
    assert.match(childSessionRow.textContent, /子代理会话/);
    assert.match(childSessionRow.textContent, /父会话：Parent session/);
    assert.match(
      rootElement.querySelector(".history-relations").textContent,
      /research\/worker/,
    );
    const guardian = rootElement.querySelectorAll(
      ".history-relations button",
    )[1];
    assert.match(guardian.textContent, /Guardian会话.*Guardian review/);
    await act(async () => guardian.click());
    const active = () =>
      rootElement.querySelector(".session-tab-panel:not([hidden])");
    assert.match(active().textContent, /guardian only record/);
    const back = active().querySelector(".history-relations button");
    assert.match(back.textContent, /父会话.*Parent session/);
    await act(async () => back.click());
    assert.match(active().querySelector("h1").textContent, /Parent session/);
    assert.equal(
      rootElement.querySelectorAll('.session-tabs [role="tab"]').length,
      2,
    );
    const openChild = rootElement.querySelector(".history-relations button");
    assert.ok(openChild);
    await act(async () => {
      openChild.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(
      rootElement.querySelectorAll('.session-tabs [role="tab"]').length,
      3,
    );
    assert.match(
      rootElement.querySelector(
        '.session-tab-panels > [role="tabpanel"]:not([hidden])',
      ).textContent,
      /child only record/,
    );
    assert.match(
      rootElement.querySelector(
        '.session-tab-panels > [role="tabpanel"]:not([hidden]) .agent-context',
      ).textContent,
      /research\/worker/,
    );
    const childRequestsBeforeSidebarOpen = childDetailRequests;
    await act(async () => {
      childSessionRow.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(
      rootElement.querySelectorAll('.session-tabs [role="tab"]').length,
      3,
    );
    assert.equal(childDetailRequests, childRequestsBeforeSidebarOpen);
    assert.match(
      rootElement.querySelector(
        '.session-tab-panels > [role="tabpanel"]:not([hidden])',
      ).textContent,
      /child only record/,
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
