import assert from "node:assert/strict";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createServer } from "vite";

export class TestResizeObserver {
  static instances = [];

  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    this.disconnectCount = 0;
    TestResizeObserver.instances.push(this);
  }

  observe(target) {
    this.targets.add(target);
  }
  unobserve(target) {
    this.targets.delete(target);
  }
  disconnect() {
    this.disconnectCount += 1;
    this.targets.clear();
  }

  emit(target, height) {
    this.callback([
      {
        target,
        borderBoxSize: [{ blockSize: height }],
        contentRect: { height },
      },
    ]);
  }
}

export class TestIntersectionObserver {
  static instances = [];

  constructor(callback, options) {
    this.callback = callback;
    this.options = options;
    this.targets = new Set();
    this.disconnectCount = 0;
    TestIntersectionObserver.instances.push(this);
  }

  observe(target) {
    this.targets.add(target);
  }
  disconnect() {
    this.disconnectCount += 1;
    this.targets.clear();
  }
  report(target, visible = true) {
    this.callback([
      {
        target,
        isIntersecting: visible,
        intersectionRatio: visible ? 1 : 0,
      },
    ]);
  }
}

export function setGlobal(original, key, value) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
}

export function restoreGlobals(original) {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}

export function makeEntries(count) {
  const longMarkdown =
    "Synthetic **rendered** first object\n\nSecond paragraph\n\n```js\nconst value = 1;\n```\n\n- alpha\n- beta\n\n".repeat(
      220,
    );
  return Array.from({ length: count }, (_, index) => ({
    lineNumber: index + 1,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    kind: "user",
    title: `Synthetic record ${index + 1}`,
    markdown: index === 0,
    text: index === 0 ? longMarkdown : `Synthetic body ${index + 1}`,
    raw:
      index === count - 1
        ? '{"marker":"needle-from-raw"}'
        : `{"line":${index + 1}}`,
  }));
}

export function makeSessions(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `session-${index}`,
    title: `Session ${index}${index === count - 1 ? " needle" : ""}`,
    preview: `Preview ${index}`,
    cwd: "/synthetic/project",
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
  }));
}
export async function createVirtualPage(t, { entries, sidebarSessions }) {
  TestResizeObserver.instances = [];
  TestIntersectionObserver.instances = [];
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    MouseEvent: window.MouseEvent,
    KeyboardEvent: window.KeyboardEvent,
    Event: window.Event,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    ResizeObserver: TestResizeObserver,
    IntersectionObserver: TestIntersectionObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals))
    setGlobal(original, key, value);
  const { createRoot } = await import("react-dom/client");

  const host = window.document.createElement("div");
  host.innerHTML = `
    <section class="session-tab-panel" id="panel-large"></section>
    <section class="session-tab-panel" id="panel-small"></section>
    <div id="sidebar-host"></div>`;
  window.document.body.append(host);
  const panelLarge = host.querySelector("#panel-large");
  const panelSmall = host.querySelector("#panel-small");
  for (const panel of [panelLarge, panelSmall]) {
    Object.defineProperty(panel, "clientHeight", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(panel, "scrollHeight", {
      configurable: true,
      value: 10_000_000,
    });
    panel.getBoundingClientRect = () => ({
      top: 0,
      bottom: 600,
      height: 600,
      left: 0,
      right: 960,
      width: 960,
    });
    panel.scrollTo = (options) => {
      panel.scrollTop = options.top;
    };
  }

  const originalRect = window.HTMLElement.prototype.getBoundingClientRect;
  const originalFocus = window.HTMLElement.prototype.focus;
  const implicitFocusScrolls = [];
  window.HTMLElement.prototype.focus = function focus(options) {
    originalFocus.call(this, options);
    // happy-dom does not implement the browser's focus-induced scrolling.
    // Model it so overscan focus restoration cannot silently move the viewport.
    const panel = this.closest?.(".session-tab-panel");
    if (
      !panel ||
      !this.classList?.contains("event-card") ||
      options?.preventScroll
    )
      return;
    const rect = this.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > panel.clientHeight) {
      implicitFocusScrolls.push(Number(this.dataset.entryIndex));
      panel.scrollTop +=
        rect.top < 0 ? rect.top : rect.bottom - panel.clientHeight;
    }
  };
  const measuredHeights = new Map();
  window.HTMLElement.prototype.getBoundingClientRect =
    function getBoundingClientRect() {
      if (this.classList?.contains("timeline")) {
        const panel = this.closest(".session-tab-panel");
        const top = 80 - panel.scrollTop;
        return {
          top,
          bottom: top + 9_000_000,
          height: 9_000_000,
          left: 0,
          right: 960,
          width: 960,
        };
      }
      if (this.classList?.contains("event-card")) {
        const panel = this.closest(".session-tab-panel");
        const index = Number(this.dataset.entryIndex);
        const height = measuredHeights.get(index) ?? 176;
        const top = 80 + index * 176 - panel.scrollTop;
        return {
          top,
          bottom: top + height,
          height,
          left: 0,
          right: 960,
          width: 960,
        };
      }
      if (this.classList?.contains("event-meta")) {
        const panel = this.closest(".session-tab-panel");
        const index = Number(
          this.closest(".event-card")?.dataset.entryIndex ?? 0,
        );
        const top = 88 + index * 176 - panel.scrollTop;
        return {
          top,
          bottom: top + 24,
          height: 24,
          left: 0,
          right: 960,
          width: 960,
        };
      }
      if (this.classList?.contains("session-tab-panel"))
        return {
          top: 0,
          bottom: 600,
          height: 600,
          left: 0,
          right: 960,
          width: 960,
        };
      if (this.classList?.contains("session-list"))
        return {
          top: 0,
          bottom: 480,
          height: 480,
          left: 0,
          right: 300,
          width: 300,
        };
      if (this.classList?.contains("project-group-row")) {
        const height = this.classList.contains("project-group-heading-row")
          ? 42
          : 86;
        return {
          top: 0,
          bottom: height,
          height,
          left: 0,
          right: 300,
          width: 300,
        };
      }
      return originalRect.call(this);
    };

  let vite;
  let largeRoot;
  let smallRoot;
  let sidebarRoot;
  t.after(async () => {
    await unmount();
    window.HTMLElement.prototype.focus = originalFocus;
    await vite?.close();
    window.HTMLElement.prototype.getBoundingClientRect = originalRect;
    restoreGlobals(original);
    window.happyDOM.abort();
  });
  vite = await createServer({
    configFile: new URL("../../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  const [{ Timeline }, { SessionSidebar }] = await Promise.all([
    vite.ssrLoadModule("/src/components/timeline/index.ts"),
    vite.ssrLoadModule("/src/components/sidebar/index.ts"),
  ]);
  largeRoot = createRoot(panelLarge);
  smallRoot = createRoot(panelSmall);
  sidebarRoot = createRoot(host.querySelector("#sidebar-host"));

  const searchByApi = async (query, afterLine) => {
    assert.equal(afterLine, 1);
    return query === "needle-from-raw" ? 50_000 : null;
  };
  const renderSidebar = (sessions) =>
    React.createElement(SessionSidebar, {
      sessions,
      activeSessionId: null,
      onOpenSession: () => {},
      onRefresh: () => {},
      loading: false,
    });

  await act(async () => {
    largeRoot.render(
      React.createElement(Timeline, {
        entries,
        active: true,
        onSearch: searchByApi,
      }),
    );
    smallRoot.render(
      React.createElement(Timeline, {
        entries: makeEntries(2),
        active: true,
      }),
    );
    sidebarRoot.render(renderSidebar(sidebarSessions));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  async function unmount() {
    await act(async () => {
      largeRoot?.unmount();
      smallRoot?.unmount();
      sidebarRoot?.unmount();
      largeRoot = null;
      smallRoot = null;
      sidebarRoot = null;
    });
  }
  return {
    window,
    host,
    panelLarge,
    panelSmall,
    largeRoot,
    smallRoot,
    sidebarRoot,
    Timeline,
    entries,
    measuredHeights,
    implicitFocusScrolls,
    timeline: panelLarge.querySelector(".timeline"),
    unmount,
  };
}
