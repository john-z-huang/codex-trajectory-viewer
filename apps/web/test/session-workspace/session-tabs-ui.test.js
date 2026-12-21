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

test("子代理侧栏、标签和详情标题统一显示规范化 agent_path", async () => {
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
  const instruction = "Please implement the delegated work and report back.";
  const child = {
    id: "child-file",
    sessionId: "child-thread",
    title: "",
    preview: instruction,
    cwd: "/project",
    agent_path: "/root/subagent_classification",
    agent: {
      parentThreadId: "parent-thread",
      agentPath: "/root/subagent_classification",
      nickname: "Franklin",
    },
    source: JSON.stringify({
      subagent: {
        thread_spawn: { agent_path: "/root/subagent_classification" },
      },
    }),
    updatedAt: "2026-10-15T00:00:00Z",
  };
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost/");
    if (url.pathname === "/api/pinned-projects")
      return jsonResponse({ pinnedProjects: [child.cwd] });
    if (url.pathname === "/api/sessions") return jsonResponse([child]);
    return jsonResponse(windowResponse(child));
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
      rootElement
        .querySelector(".session-toggle")
        .getAttribute("aria-expanded"),
      "false",
    );
    await act(async () => rootElement.querySelector(".session-toggle").click());
    await act(async () => {
      rootElement.querySelector(".session-list .session-item").click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const displayedTitles = [
      rootElement.querySelector(
        ".session-list .session-item .session-copy strong",
      )?.textContent,
      rootElement.querySelector(".session-tab-select")?.textContent,
      rootElement.querySelector(".session-header h1")?.textContent,
    ];
    assert.deepEqual(displayedTitles, [
      "subagent_classification",
      "subagent_classification",
      "subagent_classification",
    ]);
    for (const title of displayedTitles)
      assert.doesNotMatch(title, /Please implement the delegated work/);
    const sessionButton = rootElement.querySelector(
      ".session-list .session-item",
    );
    const accessibleName = sessionButton?.getAttribute("aria-label") ?? "";
    assert.match(accessibleName, /subagent_classification/);
    assert.doesNotMatch(accessibleName, /Please implement the delegated work/);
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

test("Guardian 会话在侧栏显示 Guardian会话而不显示子代理标签", async () => {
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
  const guardianSession = {
    id: "guardian-session",
    sessionId: "guardian-thread",
    title: "Guardian review",
    preview: "Reviewing changes",
    cwd: "",
    guardian: true,
    agent: null,
    updatedAt: "2026-10-15T00:00:00Z",
  };
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost/");
    if (url.pathname === "/api/pinned-projects")
      return jsonResponse({ pinnedProjects: ["/project"] });
    if (url.pathname === "/api/sessions")
      return jsonResponse([guardianSession]);
    return jsonResponse(windowResponse(guardianSession));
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

    const group = rootElement.querySelector(".session-group-toggle");
    assert.match(group.textContent, /Guardian会话 · 父会话未知/);
    await act(async () => group.click());
    const row = rootElement.querySelector(".session-list .session-item");
    const badge = row?.querySelector(".session-agent-badge");
    const supportingLabel = row?.querySelector(".session-copy small");
    assert.equal(badge?.textContent, "Guardian会话");
    assert.equal(supportingLabel?.textContent, "Guardian会话");
    assert.doesNotMatch(row.textContent, /子代理会话/);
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
