import assert from "node:assert/strict";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";

/** 仅封装合成 DOM 与 Vite 生命周期，搜索输入、异步结果和断言留在用例内。 */
export async function timelineFixture(t, component = "Timeline") {
  const window = new Window({ url: "http://localhost/" });
  const originals = new Map();
  const resources = { root: null, vite: null };
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    MouseEvent: window.MouseEvent,
    Event: window.Event,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (input) => {
      assert.equal(new URL(input, "http://localhost/").pathname, "/api/logs");
      return new Response("{}", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  t.after(async () => {
    if (resources.root) await act(async () => resources.root.unmount());
    await resources.vite?.close();
    await window.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  resources.vite = await createServer({
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  const modules = {
    Timeline: "timeline",
    SessionDetail: "session-detail",
    SourceTimeline: "session-evidence",
  };
  const { [component]: Component } = await resources.vite.ssrLoadModule(
    `/src/components/${modules[component]}/index.ts`,
  );
  const panel = window.document.createElement("section");
  panel.className = "session-tab-panel";
  window.document.body.append(panel);
  resources.root = createRoot(panel);
  return {
    panel,
    window,
    render: async (props) =>
      act(async () =>
        resources.root.render(React.createElement(Component, props)),
      ),
  };
}
