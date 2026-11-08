import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { timelineFixture } from "../fixtures/timeline-ui.js";

function page(revision) {
  return {
    entries: [
      {
        lineNumber: 1,
        timestamp: null,
        kind: "user",
        title: "Synthetic",
        text: "first",
        originalLocator: { revision },
      },
    ],
    rollout: { revision, totalLines: 100, pageSize: 32, startLine: 1 },
  };
}

test("后台标签的查找命中延后到重新激活后才请求目标页", async (t) => {
  const { panel, window, render } = await timelineFixture(t);
  const pending = Promise.withResolvers();
  const requested = [];
  const props = {
    ...page("revision-1"),
    onSearch: () => pending.promise,
    onNavigateLine: (line) => requested.push(line),
  };
  await render(props);
  const form = panel.querySelector(".timeline-find");
  await act(async () => {
    form.querySelector("input").value = "needle";
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await render({ ...props, active: false });

  await act(async () => pending.resolve(80));

  assert.deepEqual(requested, []);
  assert.equal(
    panel.querySelector(".timeline-navigation-status").textContent,
    "第 80 / 100 行（区分大小写）",
  );
  await render({ ...props, active: true });
  assert.deepEqual(requested, [80]);
});

test("版本变化后迟到的查找结果不能覆盖状态或触发翻页", async (t) => {
  const { panel, window, render } = await timelineFixture(t);
  const pending = Promise.withResolvers();
  const requested = [];
  const callbacks = {
    onSearch: () => pending.promise,
    onNavigateLine: (line) => requested.push(line),
  };
  await render({ ...page("revision-1"), ...callbacks });
  const form = panel.querySelector(".timeline-find");
  await act(async () => {
    form.querySelector("input").value = "needle";
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await render({ ...page("revision-2"), ...callbacks });

  await act(async () => pending.resolve(99));

  assert.deepEqual(requested, []);
  assert.deepEqual(
    [...panel.querySelectorAll(".timeline-navigation-status")].map(
      (node) => node.textContent,
    ),
    ["", ""],
  );
});
