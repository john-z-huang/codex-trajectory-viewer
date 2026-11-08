import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createServer } from "vite";

function makeSession(id, title, cwd, updatedAt) {
  return { id, title, cwd, updatedAt };
}

function setInputValue(input, value, window) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("SessionSearch 搜索项目与会话、打开选中项、刷新并在 sessions 更新时保留 query", async () => {
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
    Node: window.Node,
    MouseEvent: window.MouseEvent,
    Event: window.Event,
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
  const { createRoot } = await import("react-dom/client");

  let vite;
  let root;
  try {
    vite = await createServer({
      configFile: new URL("../../vite.config.js", import.meta.url).pathname,
      server: { middlewareMode: true },
      appType: "custom",
      logLevel: "error",
    });
    const { SessionSearch } = await vite.ssrLoadModule(
      "/src/components/sidebar/index.ts",
    );
    const host = window.document.createElement("div");
    window.document.body.append(host);
    root = createRoot(host);

    const sessions = [
      makeSession(
        "alpha-selected",
        "Alpha conversation",
        "/projects/alpha",
        "2026-10-29T00:00:03Z",
      ),
      makeSession(
        "alpha-other",
        "Alpha background task",
        "/projects/alpha",
        "2026-10-29T00:00:02Z",
      ),
      {
        ...makeSession(
          "beta-session",
          "Beta conversation",
          "/projects/beta",
          "2026-10-29T00:00:01Z",
        ),
        model: { unknown: true },
        updatedAt: { invalid: true },
      },
    ];
    let currentSessions = sessions;
    let loading = false;
    let activeSessionId = "alpha-selected";
    const openedSessions = [];
    let refreshCalls = 0;
    const render = () =>
      root.render(
        React.createElement(SessionSearch, {
          sessions: currentSessions,
          activeSessionId,
          onOpenSession: (id) => openedSessions.push(id),
          onRefresh: () => {
            refreshCalls += 1;
          },
          loading,
        }),
      );

    await act(async () => render());
    const searchInput = host.querySelector(".search-box input");
    const sessionList = host.querySelector(".session-list");
    const refreshButton = host.querySelector('[aria-label="刷新会话"]');
    assert.ok(searchInput);
    assert.ok(sessionList);

    await act(async () => setInputValue(searchInput, "beta", window));
    assert.equal(searchInput.value, "beta");
    assert.deepEqual(
      [...sessionList.querySelectorAll(".session-group-toggle strong")].map(
        (node) => node.textContent,
      ),
      ["Beta conversation"],
    );
    assert.deepEqual(
      [...sessionList.querySelectorAll(".project-heading strong")].map(
        (node) => node.textContent,
      ),
      ["beta"],
    );

    await act(async () =>
      sessionList.querySelector(".session-group-toggle").click(),
    );
    assert.match(
      sessionList.querySelector(".session-item").textContent,
      /模型未知/,
    );
    assert.match(
      sessionList.querySelector(".session-item").textContent,
      /时间未知/,
    );

    await act(async () => setInputValue(searchInput, "does-not-exist", window));
    assert.equal(sessionList.querySelectorAll(".session-item").length, 0);
    assert.match(
      sessionList.querySelector(".empty-list")?.textContent ?? "",
      /没有匹配的项目或会话/,
    );

    await act(async () => setInputValue(searchInput, "needle", window));
    currentSessions = [
      ...sessions,
      makeSession(
        "alpha-needle-added",
        "Needle follow-up",
        "/projects/alpha",
        "2026-10-29T00:00:04Z",
      ),
    ];
    await act(async () => render());
    assert.equal(
      searchInput.value,
      "needle",
      "updating sessions preserves the component-owned query",
    );
    assert.deepEqual(
      [...sessionList.querySelectorAll(".session-group-toggle strong")].map(
        (node) => node.textContent,
      ),
      ["Needle follow-up"],
    );

    await act(async () =>
      setInputValue(searchInput, "Alpha conversation", window),
    );
    const soloToggle = sessionList.querySelector(".session-group-toggle");
    assert.equal(
      soloToggle.getAttribute("aria-expanded"),
      "false",
      "单 Root 会话默认收起",
    );
    assert.match(soloToggle.textContent, /1 个会话/);
    await act(async () => soloToggle.click());
    assert.deepEqual(openedSessions, [], "点击单 Root 聚合项不打开会话");
    assert.equal(sessionList.querySelectorAll(".session-item").length, 1);
    const selected = sessionList.querySelector(
      '[data-sidebar-key="session:alpha-selected"]',
    );
    assert.ok(selected);
    assert.equal(selected.classList.contains("active"), true);
    assert.equal(selected.getAttribute("aria-current"), "page");
    await act(async () =>
      selected.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
    );
    assert.deepEqual(openedSessions, ["alpha-selected"]);

    await act(async () =>
      refreshButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      ),
    );
    assert.equal(refreshCalls, 1);
    loading = true;
    await act(async () => render());
    assert.equal(refreshButton.disabled, true);
    await act(async () =>
      refreshButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      ),
    );
    assert.equal(
      refreshCalls,
      1,
      "disabled refresh does not invoke its callback",
    );

    // 用同一组件实例验证刷新、搜索与激活变化的状态交互。
    const rootSession = {
      ...makeSession(
        "parent",
        "Parent conversation",
        "/synthetic/group",
        "2026-11-01",
      ),
      sessionId: "parent-thread",
    };
    const childSession = {
      ...makeSession("child", "Needle child", "/synthetic/group", "2026-11-02"),
      sessionId: "child-thread",
      agent: {
        parentThreadId: "parent-thread",
        parentTitle: "Parent conversation",
        conflict: false,
      },
    };
    const grandchild = {
      ...makeSession(
        "grandchild",
        "Grandchild",
        "/synthetic/group",
        "2026-11-03",
      ),
      sessionId: "grandchild-thread",
      agent: { parentThreadId: "child-thread", conflict: false },
    };
    currentSessions = [rootSession, childSession, grandchild];
    activeSessionId = "grandchild";
    loading = false;
    await act(async () => {
      setInputValue(searchInput, "", window);
      render();
    });
    const titles = () =>
      [...sessionList.querySelectorAll(".session-item strong")].map(
        (node) => node.textContent,
      );
    const toggle = () =>
      sessionList.querySelector(
        '.session-toggle[data-sidebar-key="aggregate:session:parent"]',
      );
    assert.deepEqual(titles(), []);
    assert.equal(
      toggle().querySelector("strong").textContent,
      "Parent conversation",
    );
    assert.equal(toggle().classList.contains("session-item"), false);
    assert.equal(
      toggle().getAttribute("aria-expanded"),
      "false",
      "初始选中组内会话也默认收起",
    );
    activeSessionId = "parent";
    await act(async () => render());
    assert.deepEqual(titles(), [], "切换到父会话不会自动展开");
    activeSessionId = "grandchild";
    await act(async () => render());
    assert.deepEqual(titles(), [], "切换到深层子会话不会自动展开");
    await act(async () => toggle().click());
    assert.deepEqual(titles(), ["Parent conversation"]);
    assert.equal(
      sessionList.querySelectorAll(".session-group-toggle").length,
      2,
    );
    assert.equal(
      openedSessions.length,
      1,
      "展开聚合项不会打开父会话或子会话标签",
    );
    await act(async () =>
      sessionList
        .querySelector('.session-item[data-sidebar-key="session:parent"]')
        .click(),
    );
    assert.equal(
      openedSessions.at(-1),
      "parent",
      "父会话通过组内的独立会话项打开",
    );
    currentSessions = currentSessions.map((item) => ({ ...item }));
    await act(async () => render());
    assert.equal(
      toggle().getAttribute("aria-expanded"),
      "true",
      "刷新保留展开状态",
    );
    await act(async () => setInputValue(searchInput, "Needle", window));
    assert.deepEqual(
      titles(),
      ["Parent conversation"],
      "搜索不会自动展开子聚合项",
    );
    const childToggle = () =>
      sessionList.querySelector('[data-sidebar-key="aggregate:session:child"]');
    assert.equal(childToggle().getAttribute("aria-expanded"), "false");
    await act(async () => childToggle().click());
    assert.deepEqual(titles(), [
      "Parent conversation",
      "Needle child",
      "Grandchild",
    ]);
    await act(async () => toggle().click());
    assert.deepEqual(titles(), [], "搜索结果只由点击控制收起");
    activeSessionId = "parent";
    await act(async () => render());
    assert.deepEqual(titles(), [], "搜索中切换会话也不展开");
    await act(async () => setInputValue(searchInput, "", window));
    assert.deepEqual(titles(), [], "清空搜索不改变折叠状态");
    await act(async () => toggle().click());
    assert.deepEqual(
      titles(),
      ["Parent conversation", "Needle child", "Grandchild"],
      "手动展开后保留子组的展开状态",
    );
    activeSessionId = "grandchild";
    await act(async () => render());
    assert.equal(
      sessionList
        .querySelector('[data-sidebar-key="session:grandchild"]')
        .getAttribute("aria-current"),
      "page",
    );
    await act(async () => toggle().click());
    assert.deepEqual(titles(), []);
    assert.equal(
      window.document.activeElement,
      toggle(),
      "折叠后焦点回到父级展开按钮",
    );
    await act(async () =>
      toggle().dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "End", bubbles: true }),
      ),
    );
    assert.equal(
      window.document.activeElement.dataset.sidebarKey,
      "aggregate:session:parent",
    );

    currentSessions = [
      rootSession,
      ...Array.from({ length: 500 }, (_, index) => ({
        ...childSession,
        id: "worker-" + String(index).padStart(3, "0"),
        sessionId: "worker-thread-" + index,
        title: "Worker " + index,
      })),
    ];
    activeSessionId = undefined;
    await act(async () => render());
    await act(async () => toggle().click());
    assert.equal(sessionList.getAttribute("aria-setsize"), "503");
    assert.ok(
      sessionList.querySelectorAll(".project-group-row").length <= 100,
      "展开大组仍限制虚拟行挂载数量",
    );
    await act(async () =>
      toggle().dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "End", bubbles: true }),
      ),
    );
    assert.equal(
      window.document.activeElement.dataset.sidebarKey,
      "session:worker-499",
    );
    await act(async () =>
      window.document.activeElement.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      ),
    );
    assert.equal(
      window.document.activeElement.dataset.sidebarKey,
      "aggregate:session:parent",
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
