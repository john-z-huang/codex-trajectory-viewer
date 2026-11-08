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

function installBrowserGlobals(window) {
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
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
}

function createSessionApi() {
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
  const api = { listCalls: 0, details: [] };
  async function fetch(input) {
    const url = new URL(String(input), "http://localhost/");
    if (url.pathname === "/api/sessions") {
      api.listCalls += 1;
      return { ok: true, json: async () => sessions };
    }
    api.details.push(url.pathname + url.search);
    assert.equal(url.searchParams.get("view"), "window");
    return { ok: true, json: async () => detailPayload(sessions[0]) };
  }
  return { api, fetch };
}

async function settleReact() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function mountStartupViewer(t) {
  const window = new Window({ url: "http://localhost/" });
  const restore = installBrowserGlobals(window);
  const { api, fetch } = createSessionApi();
  let vite;
  let root;
  t.after(async () => {
    try {
      if (root) await act(async () => root.unmount());
      if (vite) await vite.close();
    } finally {
      window.happyDOM.abort();
      restore();
    }
  });
  globalThis.fetch = fetch;
  const { createRoot } = await import("react-dom/client");
  vite = await createServer({
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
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
  await settleReact();
  return { host, api };
}

test("StrictMode 首次加载和空工作区刷新均只请求列表", async (t) => {
  const { host, api } = await mountStartupViewer(t);
  assert.equal(api.listCalls, 1);
  assert.deepEqual(api.details, []);
  assert.equal(host.querySelectorAll('.session-tabs [role="tab"]').length, 0);
  assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
  assert.equal(host.querySelector(".welcome h1").textContent, "选择一个会话");
  assert.equal(host.querySelector(".refresh-button").disabled, false);

  await act(async () => host.querySelector(".refresh-button").click());
  await settleReact();
  assert.equal(api.listCalls, 2);
  assert.deepEqual(api.details, []);
  assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
});

test("展开聚合项不读取轨迹，点击组内会话才请求并显示内容", async (t) => {
  const { host, api } = await mountStartupViewer(t);
  await act(async () =>
    host
      .querySelector('[data-sidebar-key="aggregate:session:session-a"]')
      .click(),
  );
  assert.deepEqual(api.details, []);
  await act(async () =>
    host.querySelector('[data-sidebar-key="session:session-a"]').click(),
  );
  await settleReact();
  assert.equal(api.details.length, 1);
  assert.match(api.details[0], /^\/api\/sessions\/session-a\?/);
  assert.equal(host.querySelectorAll('.session-tabs [role="tab"]').length, 1);
  assert.match(
    host.querySelector(".session-tab-panel").textContent,
    /Synthetic startup detail/,
  );
  assert.equal(host.querySelector(".welcome"), null);
});

test("关闭最后一个标签后刷新仍保留空工作区", async (t) => {
  const { host, api } = await mountStartupViewer(t);
  await act(async () =>
    host
      .querySelector('[data-sidebar-key="aggregate:session:session-a"]')
      .click(),
  );
  await act(async () =>
    host.querySelector('[data-sidebar-key="session:session-a"]').click(),
  );
  await settleReact();
  await act(async () => host.querySelector(".session-tab-close").click());
  await act(async () => host.querySelector(".refresh-button").click());
  await settleReact();
  assert.equal(api.listCalls, 2);
  assert.equal(api.details.length, 1, "刷新不会重新读取已关闭的会话");
  assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
  assert.equal(host.querySelector(".welcome h1").textContent, "选择一个会话");
});
