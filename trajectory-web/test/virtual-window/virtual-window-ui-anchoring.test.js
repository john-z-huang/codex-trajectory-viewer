import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createServer } from "vite";
import {
  TestResizeObserver,
  setGlobal,
  restoreGlobals,
} from "./fixtures/virtual-window-ui-helpers.js";

test("测量补偿等待新虚拟高度提交，底部增长不被旧 scrollHeight 截断", async () => {
  const window = new Window({ url: "http://localhost/" });
  const original = new Map();
  for (const [key, value] of Object.entries({
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    ResizeObserver: TestResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  }))
    setGlobal(original, key, value);
  const { createRoot } = await import("react-dom/client");
  const panel = window.document.createElement("section");
  window.document.body.append(panel);
  Object.defineProperty(panel, "clientHeight", { value: 100 });
  let scrollTop = 0;
  Object.defineProperty(panel, "scrollTop", {
    get: () =>
      Math.max(
        0,
        Math.min(
          scrollTop,
          Number.parseFloat(panel.firstChild?.style.height || "0") - 100,
        ),
      ),
    set: (value) => {
      scrollTop = Math.max(
        0,
        Math.min(
          value,
          Number.parseFloat(panel.firstChild?.style.height || "0") - 100,
        ),
      );
    },
  });
  let vite;
  const root = createRoot(panel);
  const keys = Array.from({ length: 20 }, (_, i) => `key-${i}`);
  const getScrollElement = () => panel;
  try {
    vite = await createServer({
      configFile: new URL("../../vite.config.js", import.meta.url).pathname,
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
      logLevel: "error",
    });
    const { useVirtualWindow } = await vite.ssrLoadModule(
      "/src/hooks/useVirtualWindow.ts",
    );
    let virtual;
    function Harness({ active = true }) {
      virtual = useVirtualWindow({
        itemKeys: keys,
        getScrollElement,
        enabled: active,
        estimatedHeight: 100,
        maxItems: 20,
      });
      return React.createElement(
        "div",
        { ref: virtual.listRef, style: { height: virtual.range.totalHeight } },
        keys.map((key, i) =>
          React.createElement("div", {
            key,
            ref: (node) => virtual.registerItem(key, node),
            "data-virtual-key": key,
            "data-virtual-index": i,
          }),
        ),
      );
    }
    await act(async () => root.render(React.createElement(Harness)));
    panel.scrollTop = 1900;
    await act(async () => virtual.refreshWindow());
    const node = panel.querySelector('[data-virtual-index="18"]');
    const observer = TestResizeObserver.instances.findLast((candidate) =>
      candidate.targets.has(node),
    );
    await act(async () => observer.emit(node, 200));
    assert.equal(panel.firstChild.style.height, "2100px");
    assert.equal(
      panel.scrollTop,
      2000,
      "full correction applies after total height grows",
    );
    await act(async () => observer.emit(node, 100));
    assert.equal(panel.scrollTop, 1900, "shrink preserves the same anchor");
    panel.scrollTop = 0;
    await act(async () => virtual.refreshWindow());
    await act(async () => observer.emit(node, 200));
    assert.equal(
      panel.scrollTop,
      0,
      "content below the viewport does not move the top",
    );
    await act(async () =>
      root.render(React.createElement(Harness, { active: false })),
    );
    await act(async () => observer.emit(node, 300));
    assert.equal(
      panel.scrollTop,
      0,
      "late observer callbacks cannot move a background panel",
    );
  } finally {
    await act(async () => root.unmount());
    await vite?.close();
    window.happyDOM.abort();
    restoreGlobals(original);
  }
});
