import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createServer } from "vite";

import { windowResponse } from "./fixtures/session-tabs-ui-helpers.js";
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
    if (url.pathname === "/api/pinned-projects")
      return {
        ok: true,
        json: async () => ({ pinnedProjects: ["/synthetic/startup"] }),
      };
    if (url.pathname === "/api/sessions") {
      api.listCalls += 1;
      return { ok: true, json: async () => sessions };
    }
    api.details.push(url.pathname + url.search);
    assert.equal(url.search, "");
    return {
      ok: true,
      json: async () => windowResponse(sessions[0], "Synthetic startup detail"),
    };
  }
  return { api, fetch };
}

async function settleReact() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function mountStartupViewer(t, override) {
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
  globalThis.fetch = override ?? fetch;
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

const json = (data) => ({ ok: true, json: async () => data });
const projects = [
  {
    id: "a",
    cwd: "/one/demo",
    name: "demo",
    sessionCount: 1,
    rootSessionCount: 1,
  },
  {
    id: "b",
    cwd: "/two/demo",
    name: "demo",
    sessionCount: 1,
    rootSessionCount: 1,
  },
];
const projectRow = (project) => ({
  id: "opaque-" + project.id,
  sessionId: "thread-" + project.id,
  title: "会话 " + project.id,
  cwd: project.cwd,
});

test("下拉框按项目名或完整路径独立筛选，清空或重开恢复原顺序", async (t) => {
  const calls = [];
  const catalog = [
    ...projects,
    { ...projects[0], id: "c", name: "文档 Café", cwd: "/three/docs" },
  ];
  const { host } = await mountStartupViewer(t, async (url) => {
    calls.push(url);
    if (url === "/api/pinned-projects") return json({ pinnedProjects: [] });
    if (url === "/api/projects") return json(catalog);
    throw new Error("意外请求 " + url);
  });
  const toggle = () =>
    act(async () => host.querySelector(".project-trigger").click());
  await toggle();
  const input = () => host.querySelector(".project-filter");
  const visible = () =>
    [...host.querySelectorAll(".project-choice")].map((button) => button.title);
  const window = host.ownerDocument.defaultView;
  const setValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  const search = (value) =>
    act(async () => {
      setValue.call(input(), value);
      input().dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  await search("  文档 CAFE\u0301  ");
  assert.deepEqual(visible(), ["/three/docs"]);
  await search("DeMo");
  assert.deepEqual(visible(), ["/one/demo", "/two/demo"]);
  await search("TWO/de");
  assert.deepEqual(visible(), ["/two/demo"]);
  await search("不存在");
  assert.deepEqual(visible(), []);
  assert.match(
    host.querySelector(".project-options").textContent,
    /没有匹配的项目/,
  );
  await search("");
  assert.deepEqual(
    visible(),
    catalog.map((p) => p.cwd),
  );
  await search("one");
  await toggle();
  await toggle();
  assert.equal(input().value, "");
  assert.deepEqual(
    visible(),
    catalog.map((p) => p.cwd),
  );
  assert.equal(host.querySelector(".search-box input").value, "");
  assert.deepEqual(calls, ["/api/pinned-projects", "/api/projects"]);
});

test("空置顶按需读取项目，快速切换忽略迟到的响应，返回后仍可查看已打开会话", async (t) => {
  const calls = [];
  const pending = Promise.withResolvers();
  let firstSignal;
  const second = projectRow(projects[1]);
  const { host } = await mountStartupViewer(t, async (url, options) => {
    calls.push(url);
    if (url === "/api/pinned-projects") return json({ pinnedProjects: [] });
    if (url === "/api/projects") return json(projects);
    if (url === "/api/projects/a/sessions") {
      firstSignal = options.signal;
      return pending.promise;
    }
    if (url === "/api/projects/b/sessions") return json([second]);
    if (url === "/api/sessions/opaque-b")
      return json(windowResponse(second, "已选择的合成会话"));
    throw new Error("意外请求 " + url);
  });
  const click = async (selector) => {
    await act(async () => host.querySelector(selector).click());
    await settleReact();
  };
  assert.deepEqual(calls, ["/api/pinned-projects"]);
  await click(".project-trigger");
  assert.deepEqual(
    [...host.querySelectorAll(".project-choice small")].map(
      (n) => n.textContent,
    ),
    projects.map((p) => p.cwd),
  );
  await click(".project-choice");
  assert.match(host.textContent, /正在读取会话/);
  await click(".project-trigger");
  await click('.project-choice[title="/two/demo"]');
  assert.equal(firstSignal.aborted, true);
  await act(async () => pending.resolve(json([projectRow(projects[0])])));
  const list = host.querySelector('[aria-label="项目会话列表"]');
  assert.equal(list.querySelector(".session-item"), null);
  assert.match(
    list.querySelector(".session-group-toggle").textContent,
    /会话 b.*1 个会话/,
  );
  await click(".session-group-toggle");
  assert.equal(list.querySelectorAll(".session-item").length, 1);
  assert.match(list.textContent, /会话 b/);
  assert.match(list.textContent, /thread-b/);
  assert.doesNotMatch(list.textContent, /thread-a/);
  assert.equal(calls.filter((url) => url === "/api/projects").length, 1);
  assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
  await click(".session-item");
  assert.equal(calls.at(-1), "/api/sessions/opaque-b");
  await click(".project-section-heading button");
  assert.match(host.textContent, /还没有置顶项目/);
  assert.match(
    host.querySelector(".session-tab-panel").textContent,
    /已选择的合成会话/,
  );
});

test("项目会话与置顶列表按相同的根会话、子代理和 Guardian 层级展开", async (t) => {
  const project = { ...projects[0], sessionCount: 5, rootSessionCount: 2 };
  const row = (id, extra = {}) => ({
    id,
    sessionId: id,
    threadId: id,
    title: id,
    cwd: project.cwd,
    ...extra,
  });
  const sessions = [
    row("root"),
    row("worker", {
      cwd: "/worktree",
      agent: { parentThreadId: "root", conflict: false },
    }),
    row("review", { guardian: true, parentThreadId: "root" }),
    row("nested", { guardian: true, parentThreadId: "worker", cwd: "/review" }),
    row("solo", { archived: true }),
  ];
  const calls = [];
  const { host } = await mountStartupViewer(t, async (url) => {
    calls.push(url);
    if (url === "/api/pinned-projects")
      return json({ pinnedProjects: [project.cwd] });
    if (url === "/api/projects") return json([project]);
    if (url === "/api/sessions" || url === "/api/projects/a/sessions")
      return json(sessions);
    throw new Error("意外请求 " + url);
  });
  async function inspect(label) {
    const list = host.querySelector(`[aria-label="${label}"]`);
    const projectCount = () =>
      list.querySelector(".project-heading > span:last-child").textContent;
    const keys = () =>
      [...list.querySelectorAll("[data-sidebar-key]")].map(
        (el) => el.dataset.sidebarKey,
      );
    const toggle = async (id) =>
      act(async () =>
        list
          .querySelector(`[data-sidebar-key="aggregate:session:${id}"]`)
          .click(),
      );
    const initial = keys();
    assert.equal(projectCount(), "2", label + "只统计两个根会话");
    assert.deepEqual(initial, [
      "aggregate:session:root",
      "aggregate:session:solo",
    ]);
    assert.match(
      list.querySelector(".session-group-toggle").textContent,
      /4 个会话/,
    );
    await toggle("root");
    const expanded = keys();
    assert.deepEqual(expanded.slice(1, 4), [
      "session:root",
      "session:review",
      "aggregate:session:worker",
    ]);
    await toggle("worker");
    const nested = keys();
    assert.equal(projectCount(), "2");
    assert.deepEqual(
      [...list.querySelectorAll(".session-group-toggle small")].map(
        (el) => el.textContent,
      ),
      ["4 个会话", "2 个会话", "1 个会话"],
    );
    assert.deepEqual(nested.slice(4, 6), ["session:worker", "session:nested"]);
    assert.equal(list.querySelectorAll(".session-agent-badge").length, 3);
    await toggle("root");
    assert.deepEqual(keys(), initial);
    await toggle("root");
    assert.deepEqual(keys(), nested);
    return { initial, expanded, nested };
  }
  const pinned = await inspect("置顶项目列表");
  await act(async () => host.querySelector(".project-trigger").click());
  assert.equal(
    host.querySelector(".project-choice .project-count").textContent,
    "2 个会话",
  );
  await act(async () => host.querySelector(".project-choice").click());
  await settleReact();
  assert.deepEqual(await inspect("项目会话列表"), pinned);
  assert.equal(
    host.querySelector(".project-trigger .project-count").textContent,
    "2 个会话",
  );
  await act(async () => host.querySelector(".project-trigger").click());
  assert.equal(
    host.querySelector(".project-choice .project-count").textContent,
    "2 个会话",
  );
  assert.equal(host.querySelectorAll(".session-tab-panel").length, 0);
  assert.deepEqual(calls, [
    "/api/pinned-projects",
    "/api/sessions",
    "/api/projects",
    "/api/projects/a/sessions",
  ]);
});

test("目录格式错误可刷新，选中项目消失时清除旧列表并提供返回入口", async (t) => {
  let data = [{ ...projects[0], id: "../bad" }];
  const { host } = await mountStartupViewer(t, async (url) => {
    if (url === "/api/pinned-projects") return json({ pinnedProjects: [] });
    if (url === "/api/projects") return json(data);
    if (url === "/api/projects/a/sessions")
      return json([projectRow(projects[0])]);
    throw new Error("意外请求 " + url);
  });
  const click = async (selector) => {
    await act(async () => host.querySelector(selector).click());
    await settleReact();
  };
  await click(".project-trigger");
  assert.match(
    host.querySelector('[role="alert"]').textContent,
    /项目列表格式错误/,
  );
  data = projects;
  await click('[aria-label="刷新会话"]');
  await click(".project-choice");
  await click(".session-group-toggle");
  assert.match(host.textContent, /thread-a/);
  data = [];
  await click('[aria-label="刷新会话"]');
  assert.equal(host.querySelector(".session-item"), null);
  assert.match(host.textContent, /项目已不在列表中/);
  await click(".project-section-heading button");
  await click(".project-trigger");
  assert.match(host.textContent, /未发现本地项目/);
});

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
  assert.match(api.details[0], /^\/api\/sessions\/session-a$/);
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
