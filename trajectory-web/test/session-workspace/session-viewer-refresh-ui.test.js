import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createServer } from "vite";

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function settleReact() {
  await act(async () => new Promise((resolve) => setImmediate(resolve)));
}

function windowPayload(session, text) {
  const raw = JSON.stringify({
    type: "response_item",
    payload: {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text }],
    },
  });
  const byteLength = new TextEncoder().encode(raw).byteLength;
  return {
    ...session,
    filename: `${session.id}.jsonl`,
    supplement: [],
    subagents: [],
    rollout: {
      revision: `revision-${text}`,
      totalLines: 1,
      totalBytes: byteLength,
      pageSize: 32,
      startLine: 1,
      endLine: 1,
      warnings: [],
    },
    lines: [{ lineNumber: 1, byteLength, raw }],
  };
}

test("刷新状态覆盖列表与全部详情请求，列表失败和关闭标签都能收敛", async () => {
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
    Event: window.Event,
    Node: window.Node,
    MouseEvent: window.MouseEvent,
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
  const { createRoot } = await import("react-dom/client");
  original.set("fetch", Object.getOwnPropertyDescriptor(globalThis, "fetch"));

  let vite;
  let root;
  try {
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
    const listCalls = [];
    const detailCalls = [];
    globalThis.fetch = (url, options = {}) => {
      if (url === "/api/sessions") {
        if (listCalls.length === 4)
          return Promise.resolve({ ok: false, status: 503 });
        const call = { body: deferred() };
        listCalls.push(call);
        return Promise.resolve({ ok: true, json: () => call.body.promise });
      }
      const call = {
        url: String(url),
        signal: options.signal,
        body: deferred(),
      };
      detailCalls.push(call);
      if (detailCalls.length === 4)
        return Promise.resolve({ ok: false, status: 503 });
      return Promise.resolve({ ok: true, json: () => call.body.promise });
    };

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
    assert.equal(listCalls.length, 1);
    listCalls[0].body.resolve([
      {
        id: "synthetic-session-id",
        sessionId: "synthetic-thread-id",
        title: "Synthetic session",
        cwd: "/synthetic/project",
        archived: false,
        timestamp: "2026-10-29T00:00:00Z",
      },
    ]);
    await settleReact();
    assert.equal(detailCalls.length, 0, "主页仅加载列表，不自动读取轨迹");
    assert.equal(host.querySelectorAll('.session-tabs [role="tab"]').length, 0);
    await act(async () => host.querySelector(".session-group-toggle").click());
    assert.equal(detailCalls.length, 0, "展开聚合项不读取轨迹");
    await act(async () =>
      host.querySelector(".session-list .session-item").click(),
    );
    await settleReact();
    assert.equal(detailCalls.length, 1);
    assert.equal(host.querySelector(".refresh-button").textContent, "↻　刷新");
    assert.match(
      host.querySelector('[role="status"]')?.textContent ?? "",
      /正在读取会话/,
    );
    detailCalls[0].body.resolve(
      windowPayload(
        {
          sessionId: "synthetic-thread-id",
          id: "synthetic-session-id",
          title: "Synthetic session",
          filename: "synthetic.jsonl",
        },
        "initial detail",
      ),
    );
    await settleReact();
    assert.match(
      host.querySelector('[role="tabpanel"]')?.textContent ?? "",
      /initial detail/,
      "valid window payload renders the initial record",
    );
    assert.equal(host.querySelector(".refresh-button").textContent, "↻　刷新");

    await act(async () => host.querySelector(".refresh-button").click());
    await settleReact();
    assert.equal(listCalls.length, 2);
    assert.equal(detailCalls.length, 2);
    assert.equal(host.querySelector(".refresh-button").textContent, "刷新中…");

    const oldPanelTabId = host.querySelector('.session-tabs [role="tab"]').id;
    await act(async () => {
      host.querySelector(".session-tab-close").click();
      host.querySelector(".session-list .session-item").click();
    });
    await settleReact();
    assert.equal(
      detailCalls.length,
      3,
      "reopening the same session creates a distinct panel request",
    );
    assert.equal(detailCalls[1].signal.aborted, true);
    assert.equal(
      host.querySelector('.session-tabs [role="tab"]').id === oldPanelTabId,
      false,
    );
    detailCalls[1].body.resolve(
      windowPayload(
        {
          id: "synthetic-session-id",
          sessionId: "synthetic-thread-id",
          title: "Synthetic session",
        },
        "late old panel",
      ),
    );
    await settleReact();
    assert.equal(
      host.querySelector(".refresh-button").textContent,
      "刷新中…",
      "late settlement from the closed tab cannot clear its replacement",
    );
    assert.match(
      host.querySelector('[role="status"]')?.textContent ?? "",
      /正在读取会话/,
    );

    listCalls[1].body.resolve([
      {
        id: "synthetic-session-id",
        sessionId: "synthetic-thread-id",
        title: "Synthetic session",
        cwd: "/synthetic/project",
      },
    ]);
    await settleReact();
    assert.equal(
      host.querySelector(".refresh-button").textContent,
      "刷新中…",
      "the batch still waits for the replacement panel",
    );
    detailCalls[2].body.resolve(
      windowPayload(
        {
          sessionId: "synthetic-thread-id",
          id: "synthetic-session-id",
          title: "Synthetic session",
          filename: "synthetic.jsonl",
        },
        "replacement detail",
      ),
    );
    await settleReact();
    assert.match(
      host.querySelector('[role="tabpanel"]')?.textContent ?? "",
      /replacement detail/,
      "replacement window data is rendered after refresh",
    );
    assert.equal(host.querySelector(".refresh-button").textContent, "↻　刷新");

    await act(async () => host.querySelector(".refresh-button").click());
    await settleReact();
    assert.equal(listCalls.length, 3);
    assert.equal(detailCalls.length, 4);
    assert.equal(host.querySelector(".refresh-button").textContent, "刷新中…");
    listCalls[2].body.resolve([
      {
        id: "synthetic-session-id",
        sessionId: "synthetic-thread-id",
        title: "Synthetic session",
        cwd: "/synthetic/project",
      },
    ]);
    await settleReact();
    assert.equal(
      host.querySelector(".refresh-button").textContent,
      "↻　刷新",
      "a failed detail response settles the refresh batch",
    );
    assert.match(
      host.querySelector('[role="alert"]')?.textContent ?? "",
      /会话读取失败（503）/,
    );

    await act(async () => host.querySelector(".refresh-button").click());
    await settleReact();
    assert.equal(listCalls.length, 4);
    assert.equal(detailCalls.length, 5);
    assert.equal(host.querySelector(".refresh-button").textContent, "刷新中…");
    await act(async () => host.querySelector(".session-tab-close").click());
    assert.equal(detailCalls[4].signal.aborted, true);
    listCalls[3].body.resolve([
      {
        id: "synthetic-session-id",
        sessionId: "synthetic-thread-id",
        title: "Synthetic session",
        cwd: "/synthetic/project",
      },
    ]);
    await settleReact();
    assert.equal(
      host.querySelector(".refresh-button").textContent,
      "↻　刷新",
      "closing a panel settles its pending refresh work",
    );
    detailCalls[4].body.resolve(
      windowPayload(
        {
          id: "synthetic-session-id",
          sessionId: "synthetic-thread-id",
          title: "Synthetic session",
        },
        "late",
      ),
    );
    await settleReact();

    await act(async () => host.querySelector(".refresh-button").click());
    await settleReact();
    assert.equal(
      listCalls.length,
      4,
      "the next list request fails before creating a deferred body",
    );
    assert.equal(host.querySelector(".refresh-button").textContent, "↻　刷新");
    assert.match(
      host.querySelector('[role="alert"]')?.textContent ?? "",
      /503/,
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
