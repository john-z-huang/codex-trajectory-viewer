import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createServer } from "vite";

function detailPayload(session) {
  const raw = JSON.stringify({
    type: "event_msg",
    payload: { type: "user_message", message: "Synthetic startup detail" },
  });
  return {
    ...session,
    filename: "synthetic.jsonl",
    supplement: [],
    subagents: [],
    rollout: {
      revision: "startup-revision",
      totalLines: 1,
      totalBytes: raw.length,
      startLine: 1,
      endLine: 1,
      pageSize: 32,
      warnings: [],
    },
    lines: [{ lineNumber: 1, byteLength: raw.length, raw }],
  };
}

test("主页首次加载和空工作区刷新均不自动打开或请求轨迹，点击会话后才读取", async () => {
  const window = new Window({ url: "http://localhost/" });
  const previous = new Map();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
    Node: window.Node,
    Event: window.Event,
    MouseEvent: window.MouseEvent,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  previous.set("fetch", Object.getOwnPropertyDescriptor(globalThis, "fetch"));
  const { createRoot } = await import("react-dom/client");
  const sessions = [
    {
      id: "session-a",
      sessionId: "thread-a",
      title: "Startup A",
      cwd: "/synthetic/startup",
      timestamp: "2026-11-01T00:00:00Z",
    },
    {
      id: "session-b",
      sessionId: "thread-b",
      title: "Startup B",
      cwd: "/synthetic/startup",
      timestamp: "2026-11-01T00:00:01Z",
    },
  ];
  const requests = [];
  let listCalls = 0;
  let vite;
  let root;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost/");
    if (url.pathname === "/api/sessions") {
      listCalls += 1;
      return { ok: true, json: async () => sessions };
    }
    requests.push(url.pathname + url.search);
    assert.equal(url.searchParams.get("view"), "window");
    return { ok: true, json: async () => detailPayload(sessions[0]) };
  };
  const settle = async () => {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  };
  try {
    vite = await createServer({
      configFile: new URL("../vite.config.js", import.meta.url).pathname,
      server: { middlewareMode: true },
      appType: "custom",
      logLevel: "error",
    });
    const { SessionViewer } = await vite.ssrLoadModule(
      "/src/components/SessionViewer.tsx",
    );
    const host = window.document.createElement("div");
    window.document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(SessionViewer),
        ),
      ),
    );
    await settle();
    assert.equal(listCalls, 1);
    assert.deepEqual(requests, []);
    assert.equal(host.querySelectorAll('.session-tabs [role="tab"]').length, 0);
    assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
    assert.equal(host.querySelector(".welcome h1").textContent, "选择一个会话");
    assert.equal(host.querySelector(".refresh-button").disabled, false);

    await act(async () => host.querySelector(".refresh-button").click());
    await settle();
    assert.equal(listCalls, 2);
    assert.deepEqual(requests, [], "未打开会话时刷新只请求列表");
    assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
    await act(async () =>
      host
        .querySelector('[data-sidebar-key="aggregate:session:session-a"]')
        .click(),
    );
    assert.deepEqual(requests, [], "展开聚合项不读取轨迹");
    await act(async () =>
      host.querySelector('[data-sidebar-key="session:session-a"]').click(),
    );
    await settle();
    assert.equal(requests.length, 1);
    assert.match(requests[0], /^\/api\/sessions\/session-a\?/);
    assert.equal(host.querySelectorAll('.session-tabs [role="tab"]').length, 1);
    assert.match(
      host.querySelector(".session-tab-panel").textContent,
      /Synthetic startup detail/,
    );
    assert.equal(host.querySelector(".welcome"), null);

    await act(async () => host.querySelector(".session-tab-close").click());
    await act(async () => host.querySelector(".refresh-button").click());
    await settle();
    assert.equal(listCalls, 3);
    assert.equal(requests.length, 1, "关闭最后一个会话后刷新不会重新打开");
    assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
    assert.equal(host.querySelector(".welcome h1").textContent, "选择一个会话");
  } finally {
    if (root) await act(async () => root.unmount());
    if (vite) await vite.close();
    window.happyDOM.abort();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
