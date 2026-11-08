import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import {
  createVirtualPage,
  makeEntries,
  makeSessions,
  TestResizeObserver,
  TestIntersectionObserver,
} from "./fixtures/virtual-window-ui-helpers.js";
test("时间线虚拟窗口限制挂载数量并保留阅读状态、焦点和滚动锚点", async (t) => {
  const entries = makeEntries(50000);
  const sidebarSessions = makeSessions(1000);
  const {
    window,
    host,
    panelLarge,
    largeRoot,
    Timeline,
    measuredHeights,
    implicitFocusScrolls,
    timeline,
    unmount,
  } = await createVirtualPage(t, { entries, sidebarSessions });
  const cardsInitially = [...timeline.querySelectorAll(".event-card")];
  assert.ok(cardsInitially.length > 0 && cardsInitially.length <= 100);
  assert.equal(timeline.getAttribute("aria-setsize"), "50000");
  assert.ok(
    Number.isFinite(
      Number.parseFloat(
        timeline.querySelector(".timeline-virtual-spacer").style.height,
      ),
    ),
  );

  const allInputs = [...host.querySelectorAll(".timeline-toolbar input")];
  const inputIds = allInputs.map((input) => input.id);
  assert.equal(
    new Set(inputIds).size,
    inputIds.length,
    "each open timeline owns unique label/input IDs",
  );
  for (const input of allInputs) {
    assert.equal(
      host.querySelector(`label[for="${input.id}"]`)?.getAttribute("for"),
      input.id,
    );
  }

  const first = timeline.querySelector('[data-entry-index="0"]');
  const initialObserver = TestIntersectionObserver.instances.find(
    (observer) =>
      observer.options.root === panelLarge && observer.targets.has(first),
  );
  assert.ok(initialObserver);
  await act(async () => initialObserver.report(first));
  assert.match(
    first.querySelector(".event-fragment-controls")?.textContent ?? "",
    /第 1 \/ 2 段/,
  );
  await act(async () => {
    first.querySelector(".event-fragment-controls button:last-child").click();
  });
  assert.match(
    first.querySelector(".event-fragment-controls")?.textContent ?? "",
    /第 2 \/ 2 段/,
  );
  await act(async () => first.querySelector("details summary").click());
  assert.equal(first.querySelector("details").open, true);

  const second = timeline.querySelector('[data-entry-index="1"]');
  const secondObserver = TestIntersectionObserver.instances.find(
    (observer) =>
      observer.options.root === panelLarge && observer.targets.has(second),
  );
  assert.ok(secondObserver);
  await act(async () => secondObserver.report(second));
  await act(async () =>
    second.querySelector('[aria-label="收起第 2 行 JSONL 对象"]').click(),
  );
  assert.ok(
    second.querySelector(".event-body").classList.contains("collapsed"),
  );

  const oldFirstCard = first;
  first.focus();
  panelLarge.scrollTop = 100_000;
  await act(async () => {
    panelLarge.dispatchEvent(new window.Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  assert.equal(
    timeline.querySelector('[data-entry-index="0"]'),
    null,
    "scrolling unmounts offscreen timeline cards",
  );
  assert.ok(
    [...timeline.querySelectorAll(".event-card")].every(
      (card) => Number(card.dataset.entryIndex) > 100,
    ),
  );
  assert.ok(timeline.querySelectorAll(".event-card").length <= 100);
  assert.ok(
    timeline.contains(window.document.activeElement),
    "focus moves to a mounted card when the focused row scrolls out of the window",
  );
  assert.ok(Number(window.document.activeElement.dataset.entryIndex) > 100);
  assert.equal(
    panelLarge.scrollTop,
    100_000,
    "restoring focus after virtual unmount must not pull the viewport upward",
  );
  assert.deepEqual(implicitFocusScrolls, []);
  assert.ok(
    initialObserver.disconnectCount > 0,
    "observer subscriptions are released when the window changes",
  );
  initialObserver.report(oldFirstCard, true); // A late callback from a disconnected window must be ignored.

  for (const nextTop of [120_000, 150_000]) {
    panelLarge.scrollTop = nextTop;
    await act(async () => {
      panelLarge.dispatchEvent(new window.Event("scroll"));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(
      panelLarge.scrollTop,
      nextTop,
      "successive virtual windows preserve the user scroll position",
    );
    assert.ok(
      timeline.contains(window.document.activeElement),
      "keyboard focus still follows the mounted window",
    );
    assert.deepEqual(implicitFocusScrolls, []);
  }

  const anchorIndex = Math.floor((panelLarge.scrollTop - 80) / 176);
  const firstVisibleCard = [...timeline.querySelectorAll(".event-card")].find(
    (card) => Number(card.dataset.entryIndex) < anchorIndex,
  );
  assert.ok(
    firstVisibleCard,
    "overscan renders a measured row before the viewport anchor",
  );
  const firstVisibleIndex = Number(firstVisibleCard.dataset.entryIndex);
  const timelineResizeObserver = TestResizeObserver.instances.find((observer) =>
    observer.targets.has(firstVisibleCard),
  );
  assert.ok(timelineResizeObserver);
  const scrollBeforeMeasurement = panelLarge.scrollTop;
  measuredHeights.set(firstVisibleIndex, 400);
  await act(async () => timelineResizeObserver.emit(firstVisibleCard, 400));
  assert.equal(
    panelLarge.scrollTop,
    scrollBeforeMeasurement + 224,
    "height correction above the anchor shifts scroll by the exact measured delta",
  );

  const findInput = timeline
    .closest(".session-tab-panel")
    .querySelector('input[type="search"]');
  findInput.value = "needle-from-raw";
  await act(async () =>
    timeline
      .closest(".session-tab-panel")
      .querySelector(".timeline-find")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
  );
  const lastEntry = timeline.querySelector('[data-entry-index="49999"]');
  assert.ok(
    lastEntry,
    `data search finds raw JSON text in an unmounted entry (query=${findInput.value}, status=${timeline.closest(".session-tab-panel").querySelector(".timeline-navigation-status").textContent})`,
  );
  assert.match(
    timeline
      .closest(".session-tab-panel")
      .querySelector(".timeline-navigation-status").textContent,
    /50000 \/ 50000/,
  );

  await act(async () =>
    panelLarge
      .querySelector('.timeline-toolbar [aria-label="回到会话开始处"]')
      .click(),
  );
  const restoredFirst = timeline.querySelector('[data-entry-index="0"]');
  const restoredSecond = timeline.querySelector('[data-entry-index="1"]');
  assert.ok(restoredFirst && restoredSecond);
  assert.match(
    restoredFirst.querySelector(".event-fragment-controls")?.textContent ?? "",
    /第 2 \/ 2 段/,
    "offscreen fragment position remains keyed by entry ID",
  );
  assert.equal(
    restoredFirst.querySelector("details").open,
    true,
    "offscreen raw expansion remains keyed by entry ID",
  );
  assert.ok(
    restoredSecond.querySelector(".event-body").classList.contains("collapsed"),
    "offscreen collapse state remains keyed by entry ID",
  );
  assert.equal(
    restoredFirst.querySelector(".event-controls").getAttribute("aria-hidden"),
    "true",
    "late visibility callbacks from the previous window do not expose controls",
  );

  const ordinal = timeline
    .closest(".session-tab-panel")
    .querySelector('input[type="number"]');
  ordinal.value = "1";
  await act(async () =>
    ordinal
      .closest("form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
  );
  assert.ok(timeline.querySelector('[data-entry-index="0"]'));

  const savedScrollTop = panelLarge.scrollTop;
  const activeObservers = TestResizeObserver.instances.filter((observer) =>
    observer.targets.has(timeline),
  );
  await act(async () =>
    largeRoot.render(React.createElement(Timeline, { entries, active: false })),
  );
  assert.ok(
    activeObservers.some((observer) => observer.disconnectCount > 0),
    "background timeline stops resize measurement",
  );
  panelLarge.scrollTop = 300_000;
  await act(async () => panelLarge.dispatchEvent(new window.Event("scroll")));
  assert.ok(
    timeline.querySelector('[data-entry-index="0"]'),
    "background timeline retains its last virtual window",
  );
  await act(async () =>
    largeRoot.render(React.createElement(Timeline, { entries, active: true })),
  );
  assert.ok(
    panelLarge.scrollTop >= savedScrollTop,
    "activation recalibrates from the retained panel scroll position",
  );
  assert.ok(
    !timeline.querySelector('[data-entry-index="0"]'),
    "activation restores the current viewport window",
  );

  await unmount();
  assert.ok(
    TestResizeObserver.instances.every(
      (observer) => observer.disconnectCount > 0,
    ),
    "closing all views releases every resize observer",
  );
});
