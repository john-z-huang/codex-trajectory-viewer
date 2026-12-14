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

test("10 个打开标签刷新时 JSON body 并发不超过两个，全部 settle 后才结束批次", async () => {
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

  const sessions = Array.from({ length: 10 }, (_, index) => ({
    id: `synthetic-session-${index}`,
    sessionId: `synthetic-thread-${index}`,
    title: `Synthetic session ${index}`,
    cwd: "/synthetic/project",
    timestamp: `2026-10-29T00:00:${String(index).padStart(2, "0")}Z`,
  }));
  const refreshCalls = [];
  let refreshMode = false;
  let activeBodies = 0;
  let maxActiveBodies = 0;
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
    globalThis.fetch = (input, options = {}) => {
      const url = new URL(String(input), "http://localhost/");
      if (url.pathname === "/api/sessions")
        return Promise.resolve({ ok: true, json: async () => sessions });
      const id = decodeURIComponent(url.pathname.split("/").at(-1));
      const session = sessions.find((item) => item.id === id);
      if (!session)
        return Promise.resolve({
          ok: false,
          status: 404,
          json: async () => ({ error: "missing synthetic session" }),
        });
      if (url.searchParams.get("view") === "window" && refreshMode) {
        const body = deferred();
        const call = {
          id,
          signal: options.signal,
          body,
          started: false,
          resolved: false,
        };
        refreshCalls.push(call);
        return Promise.resolve({
          ok: true,
          json: () => {
            call.started = true;
            activeBodies += 1;
            maxActiveBodies = Math.max(maxActiveBodies, activeBodies);
            return body.promise.finally(() => {
              activeBodies -= 1;
            });
          },
        });
      }
      if (url.searchParams.get("view") === "window") {
        return Promise.resolve({
          ok: true,
          json: async () => windowPayload(session, `initial ${session.title}`),
        });
      }
      if (url.searchParams.get("view") === "history")
        return Promise.resolve({
          ok: true,
          json: async () => ({ supplement: [] }),
        });
      return Promise.resolve({
        ok: false,
        status: 400,
        json: async () => ({ error: "unexpected synthetic view" }),
      });
    };

    await act(async () => {
      root.render(React.createElement(SessionViewer));
      await settleReact();
    });
    const searchInput = host.querySelector(".search-box input");
    const setSearch = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    for (let index = 0; index < sessions.length; index += 1) {
      await act(async () => {
        setSearch.call(searchInput, sessions[index].title);
        searchInput.dispatchEvent(new window.Event("input", { bubbles: true }));
        await settleReact();
      });
      await act(async () =>
        host.querySelector(".session-group-toggle").click(),
      );
      const row = host.querySelector(
        `[aria-label="打开会话：Synthetic session ${index}"]`,
      );
      assert.ok(row, `session ${index} is present in the synthetic sidebar`);
      await act(async () => {
        row.click();
        await settleReact();
      });
    }
    assert.equal(
      host.querySelectorAll('.session-tabs [role="tab"]').length,
      10,
    );
    assert.equal(
      host.querySelectorAll('[role="tabpanel"] .event-card').length,
      10,
    );

    refreshMode = true;
    await act(async () => {
      host.querySelector(".refresh-button").click();
      await settleReact();
    });
    assert.equal(
      refreshCalls.length,
      2,
      "only two scheduled window bodies start while the others remain queued",
    );
    assert.equal(activeBodies, 2);
    assert.equal(maxActiveBodies, 2);
    assert.equal(host.querySelector(".refresh-button").textContent, "刷新中…");

    let settled = 0;
    while (settled < sessions.length) {
      const next = refreshCalls.find((call) => call.started && !call.resolved);
      assert.ok(
        next,
        `a refresh body is in flight before settling request ${settled + 1}`,
      );
      next.resolved = true;
      next.body.resolve(
        windowPayload(
          sessions.find((session) => session.id === next.id),
          `refreshed ${next.id}`,
        ),
      );
      settled += 1;
      await settleReact();
      assert.ok(
        activeBodies <= 2,
        "JSON parsing and body settlement stay within the scheduler's two slots",
      );
      assert.ok(maxActiveBodies <= 2);
      if (settled < sessions.length)
        assert.equal(
          host.querySelector(".refresh-button").textContent,
          "刷新中…",
        );
    }

    assert.equal(refreshCalls.length, 10);
    assert.equal(activeBodies, 0);
    assert.equal(host.querySelector(".refresh-button").textContent, "↻　刷新");
    const refreshedCards = [
      ...host.querySelectorAll('[role="tabpanel"] .event-card'),
    ];
    assert.equal(refreshedCards.length, 10);
    for (const card of refreshedCards)
      assert.match(card.textContent, /refreshed synthetic-session-/);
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
