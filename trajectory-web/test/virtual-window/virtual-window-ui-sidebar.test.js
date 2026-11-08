import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import {
  createVirtualPage,
  makeEntries,
  makeSessions,
  TestResizeObserver,
} from "./fixtures/virtual-window-ui-helpers.js";
test("侧栏虚拟窗口支持离屏键盘导航、焦点恢复和全量搜索", async (t) => {
  const entries = makeEntries(2);
  const sidebarSessions = makeSessions(1000);
  const { window, host, unmount } = await createVirtualPage(t, {
    entries,
    sidebarSessions,
  });
  const sidebar = host.querySelector(".sidebar");
  const sessionList = sidebar.querySelector(".session-list");
  Object.defineProperty(sessionList, "clientHeight", {
    configurable: true,
    value: 480,
  });
  const sidebarResizeObserver = TestResizeObserver.instances.find((observer) =>
    observer.targets.has(sessionList),
  );
  assert.ok(sidebarResizeObserver);
  await act(async () => sidebarResizeObserver.emit(sessionList, 480));
  const mountedSessions = [
    ...sessionList.querySelectorAll(".session-group-toggle"),
  ];
  assert.ok(mountedSessions.length > 0 && mountedSessions.length <= 100);
  assert.equal(
    sessionList.getAttribute("aria-setsize"),
    "1001",
    "project headings and sessions share a flattened window",
  );
  assert.equal(
    sessionList.querySelector(".project-heading small")?.textContent,
    "/synthetic/project",
  );

  await act(async () => {
    mountedSessions[0].dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "End", bubbles: true }),
    );
  });
  const lastSession = sessionList.querySelector(
    '[data-sidebar-key="aggregate:session:session-0"]',
  );
  assert.ok(lastSession, "End reaches a session outside the initial window");
  assert.equal(
    window.document.activeElement,
    lastSession,
    "offscreen keyboard navigation restores focus after mounting",
  );
  await act(async () =>
    lastSession.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Home", bubbles: true }),
    ),
  );
  assert.equal(
    window.document.activeElement?.dataset.sidebarKey,
    "aggregate:session:session-999",
  );

  sessionList.scrollTop = 50_000;
  await act(async () => {
    sessionList.dispatchEvent(new window.Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  assert.ok(
    sessionList.contains(window.document.activeElement),
    "sidebar focus transfers to a mounted row after scrolling its focused item out",
  );
  assert.ok(window.document.activeElement.matches(".session-group-toggle"));

  sessionList.scrollTop = 50_000;
  const searchInput = sidebar.querySelector(".search-box input");
  const setInputValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  setInputValue.call(searchInput, "needle");
  await act(async () =>
    searchInput.dispatchEvent(new window.Event("input", { bubbles: true })),
  );
  assert.equal(
    sessionList.scrollTop,
    0,
    "sidebar search results reset to the top",
  );
  assert.equal(sessionList.querySelectorAll(".session-group-toggle").length, 1);
  assert.match(sessionList.textContent, /Session 999/);

  await unmount();
  assert.ok(
    TestResizeObserver.instances.every(
      (observer) => observer.disconnectCount > 0,
    ),
    "closing all views releases every resize observer",
  );
});
