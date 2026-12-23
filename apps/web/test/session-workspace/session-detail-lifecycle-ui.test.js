import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

import { windowResponse } from "./fixtures/session-tabs-ui-helpers.js";
function syntheticWindow(title) {
  return {
    ...windowResponse({ id: "synthetic-session", title }, title),
    itemsRevision: "v1",
    nextCursor: "cursor a",
  };
}
async function setup() {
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
  const vite = await createServer({
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  const { useSessionDetail } = await vite.ssrLoadModule(
    "/src/hooks/useSessionDetail.ts",
  );
  const container = window.document.createElement("div");
  window.document.body.append(container);
  const root = createRoot(container);
  let unmounted = false;
  function Harness() {
    const [refreshVersion, setRefreshVersion] = useState(0);
    const value = useSessionDetail("synthetic-session", refreshVersion, {
      active: true,
      panelId: "current",
    });
    return React.createElement(
      "div",
      null,
      React.createElement(
        "button",
        { onClick: () => setRefreshVersion((current) => current + 1) },
        "refresh",
      ),
      React.createElement(
        "button",
        { onClick: () => value.loadMore() },
        "history",
      ),
      React.createElement(
        "output",
        null,
        JSON.stringify({
          detail: value.detail,
          entries: value.detail?.turns,
          error: value.error,
          loading: value.loading,
          historyLoading: value.loading,
        }),
      ),
    );
  }
  return {
    container,
    vite,
    root,
    Harness,
    useSessionDetail,
    unmount: async () => {
      if (unmounted) return;
      await act(async () => root.unmount());
      unmounted = true;
    },
    cleanup: async () => {
      await (async () => {
        if (!unmounted) {
          await act(async () => root.unmount());
          unmounted = true;
        }
      })();
      await vite.close();
      window.happyDOM.abort();
      for (const [key, descriptor] of original) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}

test("前插更早的轮次后正向序号更新，下拉框和详情仍选中原轮次", async (t) => {
  const ui = await setup();
  t.after(ui.cleanup);
  const { SessionPanel } = await ui.vite.ssrLoadModule(
    "/src/components/workspace/SessionPanel.tsx",
  );
  const latest = syntheticWindow("当前回答");
  const earlier = syntheticWindow("较早回答");
  earlier.turns[0].id = "older";
  earlier.nextCursor = null;
  globalThis.fetch = async (url) => ({
    ok: true,
    json: async () => (String(url).includes("cursor=") ? earlier : latest),
  });
  await act(async () =>
    ui.root.render(
      React.createElement(SessionPanel, {
        active: true,
        sessionId: "synthetic-session",
        refreshVersion: 0,
        onOpenSession() {},
      }),
    ),
  );
  const picker = ui.container.querySelector('[aria-label="会话轮次"]');
  assert.match(picker.options[1].textContent, /^第 1 轮 · 当前回答/);
  await act(async () => {
    picker.value = "turn";
    const { Event } = picker.ownerDocument.defaultView;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () =>
    ui.container.querySelector(".history-page-actions button").click(),
  );
  assert.equal(picker.value, "turn");
  assert.match(picker.options[1].textContent, /^第 1 轮 · 较早回答/);
  assert.match(picker.options[2].textContent, /^第 2 轮 · 当前回答/);
  assert.equal(ui.container.querySelectorAll(".history-turn").length, 1);
  assert.equal(
    ui.container.querySelector(".history-turn").dataset.turnId,
    "turn",
  );
  assert.equal(
    ui.container.querySelector(".turn-overview h2").textContent,
    "第 2 轮",
  );
  const groupPicker = ui.container.querySelector(
    '.history-tools [aria-label="定位活动组"]',
  );
  assert.equal(groupPicker.options.length, 2);
  assert.equal(
    ui.container.querySelector(".turn-overview .group-picker"),
    null,
  );
  await act(async () => {
    picker.value = "";
    picker.dispatchEvent(
      new picker.ownerDocument.defaultView.Event("change", { bubbles: true }),
    );
  });
  assert.equal(ui.container.querySelectorAll(".group-picker").length, 1);
  assert.equal(groupPicker.options.length, 3);
  assert.match(groupPicker.options[1].textContent, /^第 1 轮 · 第 1 组/);
  assert.match(groupPicker.options[2].textContent, /^第 2 轮 · 第 1 组/);
  assert.notEqual(groupPicker.options[1].value, groupPicker.options[2].value);
  await act(async () => {
    groupPicker.value = groupPicker.options[2].value;
    groupPicker.dispatchEvent(
      new picker.ownerDocument.defaultView.Event("change", { bubbles: true }),
    );
  });
  assert.equal(picker.value, "");
  assert.equal(ui.container.querySelectorAll(".history-turn").length, 2);
  assert.equal(
    ui.container
      .querySelector('.activity-group[data-located="true"]')
      .closest(".history-turn").dataset.turnId,
    "turn",
  );
});

test("关联轮次可以取消和继续，晚到的旧页不会污染新筛选，清除后刷新仍显示全部", async (t) => {
  const ui = await setup();
  t.after(ui.cleanup);
  const { SessionPanel } = await ui.vite.ssrLoadModule(
    "/src/components/workspace/SessionPanel.tsx",
  );
  const latest = syntheticWindow("最近一轮");
  latest.turns[0].rootTurnId = "recent";
  const earlier = syntheticWindow("较早一轮");
  earlier.turns[0].id = "older";
  earlier.turns[0].rootTurnId = "older-root";
  earlier.nextCursor = null;
  const pending = [];
  globalThis.fetch = async (url, { signal }) => {
    if (!String(url).includes("cursor="))
      return { ok: true, json: async () => latest };
    const body = deferred();
    pending.push({ signal, body });
    return { ok: true, json: () => body.promise };
  };
  const open = (destination, refreshVersion = 0) =>
    act(async () =>
      ui.root.render(
        React.createElement(SessionPanel, {
          active: true,
          sessionId: "synthetic-session",
          destination,
          refreshVersion,
          onOpenSession() {},
        }),
      ),
    );
  const click = (text) =>
    act(async () =>
      [...ui.container.querySelectorAll(".history-page-actions button")]
        .find((button) => button.textContent === text)
        .click(),
    );
  const visible = () =>
    [...ui.container.querySelectorAll(".history-turn")].map(
      (row) => row.dataset.turnId,
    );
  await open({ rootTurnId: "older-root" });
  assert.deepEqual(visible(), []);
  assert.match(ui.container.textContent, /正在查找更早的关联轮次/);
  const inventory = () =>
    ui.container.querySelector(".dialogue-types").textContent;
  assert.match(inventory(), /正在加载，待确认/);
  await click("取消读取");
  assert.match(inventory(), /已取消读取，待确认/);
  assert.doesNotMatch(inventory(), /当前会话没有该内容/);
  assert.equal(pending[0].signal.aborted, true);
  assert.match(ui.container.textContent, /尚未查完/);
  assert.equal(pending.length, 1);
  await click("继续查找关联轮次");
  const missing = { rootTurnId: "unknown" };
  await open(missing);
  assert.equal(pending[1].signal.aborted, true);
  await act(async () => pending[1].body.resolve(earlier));
  assert.match(ui.container.textContent, /正在查找更早的关联轮次/);
  await act(async () => pending[2].body.resolve(earlier));
  assert.match(ui.container.textContent, /未找到对应轮次/);
  assert.deepEqual(visible(), []);
  await click("清除筛选");
  assert.deepEqual(visible(), ["older", "turn"]);
  await open(missing, 1);
  assert.deepEqual(visible(), ["turn"]);
  assert.equal(ui.container.querySelector(".linked-turns"), null);
  assert.equal(pending.length, 3);
});

test("多面板详情请求最多并发两个并优先活动标签，关闭面板会取消其排队请求", async () => {
  const ui = await setup();
  const calls = [];
  globalThis.fetch = (url, options) => {
    const body = deferred();
    const urlValue = new URL(String(url), "http://localhost/");
    const call = {
      id: decodeURIComponent(urlValue.pathname.split("/").at(-1)),
      url: String(url),
      signal: options.signal,
      body,
      jsonCalls: 0,
    };
    calls.push(call);
    return Promise.resolve({
      ok: true,
      json: () => {
        call.jsonCalls += 1;
        return body.promise;
      },
    });
  };
  function Panel({ sessionId, active }) {
    ui.useSessionDetail(sessionId, 1, { active });
    return null;
  }
  function MultiPanel({ ids }) {
    return React.createElement(
      React.Fragment,
      null,
      ...ids.map((id) =>
        React.createElement(Panel, {
          key: id,
          sessionId: id,
          active: id === "session-c",
        }),
      ),
    );
  }
  try {
    await act(async () =>
      ui.root.render(
        React.createElement(MultiPanel, {
          ids: ["session-a", "session-b", "session-c"],
        }),
      ),
    );
    await act(async () => new Promise((resolve) => setImmediate(resolve)));
    assert.deepEqual(
      calls.map((call) => call.id),
      ["session-c", "session-a"],
    );
    assert.equal(calls.length, 2);
    assert.deepEqual(
      calls.map((call) => call.jsonCalls),
      [1, 1],
      "slots remain occupied while JSON bodies are pending",
    );

    await act(async () =>
      ui.root.render(
        React.createElement(MultiPanel, { ids: ["session-a", "session-c"] }),
      ),
    );
    await act(async () => new Promise((resolve) => setImmediate(resolve)));
    assert.deepEqual(
      calls.map((call) => call.id),
      ["session-c", "session-a"],
      "closing a queued panel prevents its request from starting",
    );

    calls
      .find((call) => call.id === "session-c")
      .body.resolve(syntheticWindow("active"));
    calls
      .find((call) => call.id === "session-a")
      .body.resolve(syntheticWindow("late"));
    await act(async () => new Promise((resolve) => setImmediate(resolve)));
    assert.deepEqual(
      calls.map((call) => call.id),
      ["session-c", "session-a"],
    );
  } finally {
    await ui.cleanup();
  }
});

test("refresh prevents an already-parsing detail body from replacing newer detail", async () => {
  const ui = await setup();
  const calls = [];
  globalThis.fetch = (_url, options) => {
    const body = deferred();
    const pendingFetch = deferred();
    const call = { signal: options.signal, body, pendingFetch, jsonCalls: 0 };
    calls.push(call);
    return pendingFetch.promise;
  };
  try {
    await act(async () => ui.root.render(React.createElement(ui.Harness)));
    const staleDetail = calls[0];
    staleDetail.pendingFetch.resolve({
      ok: true,
      json: () => {
        staleDetail.jsonCalls += 1;
        return staleDetail.body.promise;
      },
    });
    await act(async () => Promise.resolve());
    assert.equal(
      staleDetail.jsonCalls,
      1,
      "the old detail JSON parse has begun",
    );

    await act(async () => {
      ui.container.querySelector("button").click();
      await Promise.resolve();
    });
    assert.equal(staleDetail.signal.aborted, true);
    const freshDetail = calls[1];
    freshDetail.pendingFetch.resolve({
      ok: true,
      json: async () =>
        syntheticWindow("fresh after refresh", [{ page: "fresh" }]),
    });
    await act(async () => Promise.resolve());
    let view = JSON.parse(ui.container.querySelector("output").textContent);
    assert.equal(view.detail.summary.title, "fresh after refresh");
    assert.equal(view.loading, false);
    assert.equal(view.error, "");

    staleDetail.body.resolve(
      syntheticWindow("stale late body", [{ page: "stale" }]),
    );
    await act(async () => Promise.resolve());
    view = JSON.parse(ui.container.querySelector("output").textContent);
    assert.equal(view.detail.summary.title, "fresh after refresh");
    assert.equal(view.detail.turns[0].items[0].text, "fresh after refresh");
    assert.equal(view.loading, false);
    assert.equal(view.error, "");
  } finally {
    await ui.cleanup();
  }
});

test("unmount aborts the detail request and a late fetch resolution never parses its body", async () => {
  const ui = await setup();
  const request = deferred();
  const body = deferred();
  let signal;
  let jsonCalls = 0;
  globalThis.fetch = (_url, options) => {
    signal = options.signal;
    return request.promise;
  };
  try {
    await act(async () => ui.root.render(React.createElement(ui.Harness)));
    await ui.unmount();
    assert.equal(signal.aborted, true);
    request.resolve({
      ok: true,
      json: () => {
        jsonCalls += 1;
        return body.promise;
      },
    });
    await act(async () => Promise.resolve());
    assert.equal(jsonCalls, 0);
  } finally {
    await ui.cleanup();
  }
});

test("翻页去重，保留当前页并提示版本冲突，关闭标签时取消旧请求", async (t) => {
  const ui = await setup();
  t.after(ui.cleanup);
  const calls = [];
  globalThis.fetch = async (url, { signal }) => {
    const response = deferred();
    calls.push({ url, signal, response });
    return response.promise;
  };
  const resolve = async (call, data) =>
    act(async () =>
      call.response.resolve({ ok: true, json: async () => data }),
    );
  const more = () =>
    act(async () => ui.container.querySelectorAll("button")[1].click());
  const state = () =>
    JSON.parse(ui.container.querySelector("output").textContent);
  await act(async () => ui.root.render(React.createElement(ui.Harness)));
  await resolve(calls[0], syntheticWindow("current"));
  await more();
  await more();
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /cursor=cursor[+]a/);
  await resolve(calls[1], {
    ...syntheticWindow("older"),
    itemsRevision: "v2",
    nextCursor: null,
  });
  assert.match(state().error, /历史已变化/);
  assert.equal(state().detail.summary.title, "current");
  await more();
  const pending = calls[2];
  await ui.unmount();
  assert.equal(pending.signal.aborted, true);
  pending.response.resolve({
    ok: true,
    json: () => assert.fail("已取消的分页不应再解析"),
  });
});
test("详情错误可刷新，迟到的请求不应覆盖当前标题", async (t) => {
  const ui = await setup();
  t.after(ui.cleanup);
  const first = deferred();
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    if (n === 1) return first.promise;
    if (n === 2)
      return { ok: false, json: async () => ({ error: "读取失败" }) };
    return { ok: true, json: async () => syntheticWindow("最新") };
  };
  await act(async () => ui.root.render(React.createElement(ui.Harness)));
  const refresh = () =>
    act(async () => ui.container.querySelector("button").click());
  await refresh();
  assert.match(ui.container.textContent, /读取失败/);
  await refresh();
  let parsed = false;
  await act(async () =>
    first.resolve({
      ok: true,
      json: () => {
        parsed = true;
        return syntheticWindow("旧标题");
      },
    }),
  );
  assert.equal(parsed, false);
  assert.match(ui.container.textContent, /最新/);
});
