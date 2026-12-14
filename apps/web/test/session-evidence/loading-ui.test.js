import assert from "node:assert/strict";
import test from "node:test";
import React, { act, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { createServer } from "vite";
import {
  appendRolloutPage,
  initialEvidenceData,
} from "../../src/components/session-evidence/data.ts";

function history(page, hasMore, id = `item-${page}`) {
  return [
    {
      database: "thread_history_1.sqlite",
      available: true,
      tables: [
        {
          table: "thread_items",
          available: true,
          rows: [{ id, turn_id: "turn-1", item_type: "user_message" }],
          pagination: { page, pageSize: 1, totalRows: 2, hasMore },
        },
      ],
    },
  ];
}

function input(overrides = {}) {
  return {
    active: false,
    detail: {
      id: "synthetic-session",
      sessionId: "synthetic-thread",
      supplementRevision: "sqlite-1",
      supplement: [
        {
          database: "state_5.sqlite",
          available: true,
          tables: [
            {
              table: "threads",
              available: true,
              rows: [{ title: "metadata" }],
            },
          ],
        },
        ...history(1, true),
      ],
    },
    rollout: { revision: "rollout-1", totalLines: 300 },
    ...overrides,
  };
}

function pageFor(url, totalLines = 300) {
  const line = Number(url.searchParams.get("line"));
  const endLine = Math.min(line + 31, totalLines);
  const lines = Array.from({ length: endLine - line + 1 }, (_, index) => {
    const lineNumber = line + index;
    const raw = JSON.stringify({
      type: "event_msg",
      payload: { type: "agent_message", message: `message-${lineNumber}` },
    });
    return { lineNumber, raw, byteLength: raw.length, oversized: false };
  });
  return {
    rollout: {
      revision: url.searchParams.get("revision"),
      totalLines,
      startLine: line,
      endLine,
      pageSize: 32,
    },
    lines,
  };
}

async function setup(handler, observe = () => {}) {
  const window = new Window({ url: "http://localhost/" });
  const descriptors = new Map();
  for (const [key, value] of Object.entries({
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: handler,
  })) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  const vite = await createServer({
    root: new URL("../../", import.meta.url).pathname,
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    logLevel: "error",
  });
  const { useSessionEvidence } = await vite.ssrLoadModule(
    "/src/components/session-evidence/useSessionEvidence.ts",
  );
  const container = window.document.createElement("div");
  window.document.body.append(container);
  const root = createRoot(container);
  let current;
  function Observer({ options, value }) {
    useLayoutEffect(() => {
      observe("layout", options, value);
    });
    useEffect(() => {
      observe("effect", options, value);
    });
    return null;
  }
  function Harness({ options }) {
    current = useSessionEvidence(options);
    return React.createElement(Observer, { options, value: current });
  }
  return {
    value: () => current,
    render: (options) =>
      act(async () => {
        root.render(React.createElement(Harness, { options }));
        await new Promise((resolve) => setImmediate(resolve));
      }),
    cleanup: async () => {
      await act(async () => root.unmount());
      await vite.close();
      window.happyDOM.abort();
      for (const [key, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}

test("整合页按需读取有界批次，并累计 JSONL 与 SQLite 历史而保留元数据", async () => {
  const calls = [];
  const ui = await setup(async (request) => {
    const url = new URL(String(request), "http://localhost/");
    calls.push(url);
    const value =
      url.searchParams.get("view") === "page"
        ? pageFor(url)
        : { supplement: history(2, false) };
    return { ok: true, json: async () => value };
  });
  try {
    await ui.render(input());
    assert.equal(calls.length, 0);
    await ui.render(input({ active: true }));
    assert.equal(ui.value().loadedLines, 256);
    assert.equal(ui.value().rolloutComplete, false);
    assert.equal(
      calls.filter((url) => url.searchParams.get("view") === "page").length,
      8,
    );
    assert.equal(ui.value().historyComplete, true);
    const sources = ui.value().sources;
    assert.equal(sources[0].tables[0].rows[0].title, "metadata");
    assert.deepEqual(
      sources[1].tables[0].rows.map((row) => row.id),
      ["item-1", "item-2"],
    );
    assert.equal(
      calls
        .find((url) => url.searchParams.get("view") === "history")
        .searchParams.get("supplementRevision"),
      "sqlite-1",
    );
    await act(async () => {
      ui.value().loadMore();
      ui.value().loadMore();
      await new Promise((resolve) => setImmediate(resolve));
    });
    assert.equal(ui.value().loadedLines, 300);
    assert.equal(ui.value().entries.length, 300);
    assert.equal(ui.value().rolloutComplete, true);
    assert.equal(calls.length, 11);
  } finally {
    await ui.cleanup();
  }
});

test("补写未换行的尾行时只替换该行，失败后再刷新沿用已读记录和历史页", async () => {
  const calls = [];
  let failOnce = true;
  const ui = await setup(async (request) => {
    const url = new URL(String(request), "http://localhost");
    if (url.searchParams.get("view") === "history") {
      calls.push("history");
      return {
        ok: true,
        json: async () => ({ supplement: history(2, false) }),
      };
    }
    calls.push(url.searchParams.get("line"));
    const initial = url.searchParams.get("revision") === "rollout-1";
    if (!initial && failOnce) {
      failOnce = false;
      return {
        ok: false,
        status: 409,
        json: async () => ({ code: "revision_mismatch" }),
      };
    }
    const page = pageFor(url, initial ? 2 : 3);
    if (initial) page.lines[1].raw = "{";
    return { ok: true, json: async () => page };
  });
  try {
    await ui.render(
      input({
        active: true,
        rollout: { revision: "rollout-1", totalLines: 2 },
      }),
    );
    const original = ui.value().entries;
    assert.equal(original[1].kind, "invalid");
    const rollout = {
      revision: "rollout-2",
      totalLines: 3,
      continuation: { revision: "rollout-1", recheckLastLine: true },
    };
    await ui.render(input({ active: true, rollout }));
    assert.match(ui.value().error, /刷新/);
    assert.ok(ui.value().entries === original);
    await ui.render(
      input({
        active: true,
        rollout: { revision: "rollout-2", totalLines: 3 },
      }),
    );
    assert.equal(ui.value().error, null);
    assert.ok(ui.value().entries[0] === original[0]);
    assert.deepEqual(
      ui.value().entries.map((entry) => entry.lineNumber),
      [1, 2, 3],
    );
    assert.match(ui.value().entries[1].raw, /message-2/);
    assert.equal(ui.value().sources[1].tables[0].rows.length, 2);
    assert.deepEqual(calls, ["1", "history", "2", "2"]);
    await ui.render(
      input({
        active: true,
        rollout,
        detail: { ...input().detail, supplementRevision: "sqlite-2" },
      }),
    );
    assert.equal(calls.at(-1), "history");
    assert.equal(calls.length, 5);
    assert.ok(ui.value().entries[0] === original[0]);
  } finally {
    await ui.cleanup();
  }
});

test("切换隐藏与版本变化会取消旧请求，迟到响应不能污染新的整合数据", async () => {
  const calls = [];
  const ui = await setup(
    (request, options) =>
      new Promise((resolve) => {
        calls.push({
          url: new URL(String(request), "http://localhost/"),
          signal: options.signal,
          resolve,
        });
      }),
  );
  const initial = input({ active: true });
  initial.detail.supplement = [];
  try {
    await ui.render(initial);
    assert.equal(calls.length, 1);
    await ui.render({ ...initial, active: false });
    assert.equal(calls[0].signal.aborted, true);
    assert.equal(ui.value().loading, false);
    await ui.render({
      ...initial,
      rollout: { revision: "rollout-2", totalLines: 1 },
    });
    assert.equal(calls.length, 2);
    let obsoleteParsed = false;
    await act(async () => {
      calls[0].resolve({
        ok: true,
        json: async () => {
          obsoleteParsed = true;
          return pageFor(calls[0].url);
        },
      });
      calls[1].resolve({
        ok: true,
        json: async () => pageFor(calls[1].url, 1),
      });
      await new Promise((resolve) => setImmediate(resolve));
    });
    assert.equal(obsoleteParsed, false);
    assert.equal(ui.value().entries.length, 1);
    assert.equal(ui.value().loadedLines, 1);
    assert.equal(ui.value().rolloutComplete, true);
  } finally {
    await ui.cleanup();
  }
});

test("SQLite 快照冲突不会丢弃成功 JSONL，重试只补充未完成来源", async () => {
  let historyAttempts = 0;
  const calls = [];
  const ui = await setup(async (request) => {
    const url = new URL(String(request), "http://localhost/");
    calls.push(url);
    if (url.searchParams.get("view") === "page")
      return { ok: true, json: async () => pageFor(url, 1) };
    historyAttempts += 1;
    if (historyAttempts === 1)
      return {
        ok: false,
        status: 409,
        json: async () => ({ code: "stale_revision" }),
      };
    return { ok: true, json: async () => ({ supplement: history(2, false) }) };
  });
  try {
    await ui.render(
      input({
        active: true,
        rollout: { revision: "rollout-1", totalLines: 1 },
      }),
    );
    assert.equal(ui.value().entries.length, 1);
    assert.equal(ui.value().rolloutComplete, true);
    assert.equal(ui.value().historyComplete, false);
    assert.match(ui.value().error, /刷新/);
    await act(async () => {
      ui.value().loadMore();
      await new Promise((resolve) => setImmediate(resolve));
    });
    assert.equal(ui.value().error, null);
    assert.equal(ui.value().historyComplete, true);
    assert.equal(
      calls.filter((url) => url.searchParams.get("view") === "page").length,
      1,
    );
    assert.deepEqual(
      ui.value().sources[1].tables[0].rows.map((row) => row.id),
      ["item-1", "item-2"],
    );
  } finally {
    await ui.cleanup();
  }
});

test("整合数据保留空行和损坏行，受限 JSON 不参与关联也不保留完整原文", () => {
  const options = input();
  const deep = JSON.stringify({
    nested: Array.from({ length: 40 }).reduce((value) => ({ value }), {}),
  });
  const page = {
    rollout: { revision: "rollout-1", totalLines: 4, endLine: 4 },
    lines: [
      { lineNumber: 1, raw: "{", byteLength: 1 },
      { lineNumber: 2, raw: "", byteLength: 0 },
      { lineNumber: 3, raw: deep, byteLength: deep.length },
      { lineNumber: 4, oversized: true, byteLength: 100_000 },
    ],
  };
  const result = appendRolloutPage(
    initialEvidenceData(options.detail, options.rollout),
    page,
    options.detail.id,
  );
  assert.deepEqual(
    result.entries.map((entry) => entry.kind),
    ["invalid", "empty", "oversized", "oversized"],
  );
  assert.equal(result.entries[0].raw, "{");
  assert.equal(result.entries[2].raw, "");
  assert.equal(result.entries[2].record, null);
  assert.equal(result.entries[3].record, null);
  assert.equal(result.rolloutComplete, true);
});

test("详情已翻至 SQLite 后续页时，整合历史仍从第一页开始", () => {
  const options = input();
  options.detail.supplement[1] = history(4, true, "later-page-item")[0];
  const result = initialEvidenceData(options.detail, options.rollout);
  assert.equal(result.nextHistoryPage, 1);
  assert.equal(result.historyComplete, false);
  assert.deepEqual(result.sources[1].tables[0].rows, []);
  assert.equal(result.sources[0].tables[0].rows[0].title, "metadata");
});

test("版本切换的每次提交均不向子 effect 暴露新版本与旧记录组合", async () => {
  const observations = [];
  let resolveNew;
  const ui = await setup(
    (request) => {
      const url = new URL(String(request), "http://localhost/");
      const page = pageFor(url, 1);
      page.lines[0].raw = JSON.stringify({
        type: "event_msg",
        payload: {
          type: "agent_message",
          message: url.searchParams.get("revision"),
        },
      });
      const response = { ok: true, json: async () => page };
      if (url.searchParams.get("revision") === "rollout-1")
        return Promise.resolve(response);
      return new Promise((resolve) => {
        resolveNew = () => resolve(response);
      });
    },
    (phase, options, value) =>
      observations.push({
        phase,
        revision: options.rollout.revision,
        raw: value.entries.map((entry) => entry.raw).join(""),
      }),
  );
  const options = input({
    active: true,
    rollout: { revision: "rollout-1", totalLines: 1 },
  });
  options.detail.supplement = [];
  try {
    await ui.render(options);
    assert.match(ui.value().entries[0].raw, /rollout-1/);
    await ui.render({
      ...options,
      rollout: { revision: "rollout-2", totalLines: 1 },
    });
    assert.equal(ui.value().entries.length, 0);
    await act(async () => {
      resolveNew();
      await Promise.resolve();
    });
    const newVersion = observations.filter(
      (value) => value.revision === "rollout-2",
    );
    assert.ok(newVersion.some((value) => value.phase === "layout"));
    assert.ok(newVersion.some((value) => value.phase === "effect"));
    assert.ok(newVersion.every((value) => !value.raw.includes("rollout-1")));
    assert.match(ui.value().entries[0].raw, /rollout-2/);
  } finally {
    await ui.cleanup();
  }
});
