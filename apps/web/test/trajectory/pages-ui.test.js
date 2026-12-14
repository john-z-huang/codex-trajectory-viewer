import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { timelineFixture } from "../fixtures/timeline-ui.js";
import { projectRolloutLines } from "../../src/lib/rollout.ts";

function fixture() {
  const records = [
    {
      type: "event_msg",
      payload: { task_started: { turn_id: "turn", started_at: 1800000000 } },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        call_id: "c",
        arguments: "input-marker",
      },
    },
    {
      type: "event_msg",
      payload: {
        type: "exec_command_end",
        call_id: "c",
        exit_code: 7,
        aggregated_output: "plain **result**",
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "c",
        output: "plain **result**",
      },
    },
    {
      type: "event_msg",
      payload: {
        type: "task_complete",
        turn_id: "turn",
        completed_at: 1800000002,
      },
    },
  ];
  const lines = records.map((value, index) => ({
    raw: JSON.stringify(value),
    lineNumber: index + 1,
  }));
  const rollout = {
    startLine: 1,
    endLine: 5,
    pageSize: 32,
    totalLines: 5,
    revision: "json-1",
  };
  const rows = [
    {
      turn_id: "turn",
      item_id: "c",
      item_json: JSON.stringify({
        type: "commandExecution",
        command: "sql-marker",
        exitCode: 7,
        aggregatedOutput: "plain **result**",
      }),
    },
    {
      turn_id: "turn",
      item_id: "output",
      item_json: JSON.stringify({
        type: "functionCallOutput",
        callId: "c",
        output: "plain **result**",
      }),
    },
  ];
  const detail = {
    id: "opaque",
    sessionId: "thread",
    title: "fixture",
    filename: "fixture.jsonl",
    subagents: [],
    supplementRevision: "history-1",
    supplement: [
      {
        database: "thread_history_1.sqlite",
        available: true,
        tables: [
          {
            table: "thread_turns",
            available: true,
            rows: [{ turn_id: "turn", status: "completed" }],
          },
          {
            table: "thread_items",
            available: true,
            rows,
            pagination: { page: 1, pageSize: 50, totalRows: 2, hasMore: false },
          },
        ],
      },
    ],
  };
  const timeline = projectRolloutLines(lines, {
    sessionId: detail.id,
    revision: rollout.revision,
  });
  return { lines, rollout, detail, timeline };
}
const click = (element) => act(async () => element.click());
function mode(panel, raw) {
  return panel.querySelectorAll(".timeline-mode button")[Number(raw)];
}
function visible(panel) {
  return panel.querySelector(".session-source-panel:not([hidden])");
}
function checkActivity(panel, marker, count) {
  assert.equal(mode(panel, false).getAttribute("aria-pressed"), "true");
  assert.equal(panel.querySelectorAll(".event-card").length, 1);
  const tool = panel.querySelector('[data-logical-kind="tool"]');
  assert.ok(tool.textContent.includes(marker));
  assert.equal(tool.textContent.split("plain **result**").length, 2);
  assert.match(tool.textContent, /退出码 7/);
  assert.match(tool.textContent, new RegExp(count + " 条证据"));
  assert.match(tool.querySelector(".logical-turn").textContent, /已完成/);
}
test("三个来源按各自证据显示一张卡片，切换原始记录可独立定位每一行和历史序号", async (t) => {
  const { panel, render, window } = await timelineFixture(t, "SessionDetail");
  const { lines, ...props } = fixture();
  const raw = [];
  globalThis.fetch = async (input) => {
    const url = new URL(input, "http://localhost/");
    if (url.searchParams.get("view") === "page")
      return Response.json({ rollout: props.rollout, lines });
    if (url.searchParams.get("view") === "raw") {
      raw.push(url);
      return Response.json({
        lineNumber: 4,
        offset: 0,
        done: true,
        raw: lines[3].raw,
        revision: "json-1",
      });
    }
    return Response.json({});
  };
  await render({ ...props, onSearch: async () => 4 });
  const tabs = panel.querySelectorAll(".session-source-tab");
  const json = visible(panel);
  checkActivity(json, "input-marker", 3);
  assert.doesNotMatch(json.textContent, /sql-marker/);
  assert.match(json.querySelector(".logical-turn").textContent, /2000 ms/);
  const toggle = async (details) =>
    act(async () => {
      details.open = true;
      details.dispatchEvent(new window.Event("toggle"));
    });
  await toggle(json.querySelector(".event-body details"));
  const phases = json.querySelectorAll(".event-body .logical-phase");
  assert.equal(phases.length, 3);
  await toggle(phases[2]);
  assert.equal(raw.length, 1);
  assert.equal(raw[0].searchParams.get("line"), "4");
  assert.equal(raw[0].searchParams.get("revision"), "json-1");
  const query = json.querySelector(".timeline-find input");
  query.value = "result";
  await click(query.form.querySelector("button"));
  assert.equal(mode(json, true).getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    [...json.querySelectorAll(".event-card")].map((e) => e.dataset.lineNumber),
    ["1", "2", "3", "4", "5"],
  );
  await click(tabs[1]);
  const sqlite = visible(panel);
  checkActivity(sqlite, "sql-marker", 2);
  assert.doesNotMatch(sqlite.textContent, /input-marker/);
  await click(mode(sqlite, true));
  assert.deepEqual(
    [...sqlite.querySelectorAll(".event-card")].map(
      (e) => e.dataset.lineNumber,
    ),
    ["1", "2"],
  );
  await click(tabs[2]);
  const tree = visible(panel);
  const deadline = Date.now() + 5000;
  while (!tree.querySelector(".task-tree-complete")) {
    assert.ok(Date.now() < deadline, "会话树模块或两种来源加载超时");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  const tools = tree.querySelectorAll('[data-tree-kind="tool"] button');
  assert.equal(tools.length, 1);
  await click(tools[0]);
  const inspector = tree.querySelector(".task-tree-inspector");
  assert.equal(inspector.querySelectorAll(".evidence-event").length, 5);
  assert.equal(inspector.querySelectorAll(".event-content").length, 1);
  assert.match(inspector.textContent, /input-marker/);
  assert.match(inspector.textContent, /退出码 7/);
  await click(tree.querySelector(".turn-evidence-button"));
  assert.equal(
    tree.querySelectorAll(".task-tree-inspector .evidence-event").length,
    3,
  );
  await click(tabs[0]);
  assert.equal(mode(json, true).getAttribute("aria-pressed"), "true");
});
test("跨页补全沿用活动身份，筛选只影响可见性，刷新切断旧快照", async (t) => {
  const { panel, render } = await timelineFixture(t, "SourceTimeline");
  const { timeline, rollout, detail } = fixture();
  const page = (start, revision = "json-1") => ({
    detail,
    sessionId: detail.id,
    entries: timeline.slice(start - 1, start + 1).map((entry) => ({
      ...entry,
      originalLocator: { ...entry.originalLocator, revision },
    })),
    rollout: { ...rollout, startLine: start, pageSize: 2, revision },
  });
  await render(page(1));
  const tool = () => panel.querySelector('[data-logical-kind="tool"]');
  const key = tool().dataset.eventKey;
  assert.match(tool().textContent, /返回未记录/);
  await render(page(3));
  assert.equal(tool().dataset.eventKey, key);
  assert.match(tool().textContent, /input-marker/);
  assert.match(tool().textContent, /结果已返回/);
  await render(page(1));
  assert.match(tool().textContent, /结果已返回/);
  const filter = [
    ...panel.querySelectorAll(".conversation-type-filter label"),
  ].find((element) => element.textContent === "工具结果");
  await click(filter.querySelector("input"));
  assert.match(tool().textContent, /结果已返回/);
  await render(page(1, "json-2"));
  assert.match(tool().textContent, /返回未记录/);
  assert.doesNotMatch(panel.textContent, /plain \*\*result/);
});
