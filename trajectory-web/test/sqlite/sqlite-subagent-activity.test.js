import assert from "node:assert/strict";
import test from "node:test";
import {
  projectSqliteRow,
  projectSqliteTimelineRow,
} from "../../src/lib/sqlite-history.ts";
import { parseRolloutText } from "../../src/lib/rollout.ts";
import { buildUnifiedTimeline } from "../../src/components/unified-timeline/model.ts";

function activityRow(payload = {}, row = {}) {
  return {
    thread_id: "parent-thread",
    turn_id: "turn-one",
    item_id: "activity-one",
    item_type: "subAgentActivity",
    item_json: JSON.stringify({
      type: "subAgentActivity",
      id: "activity-one",
      kind: "started",
      agentThreadId: "child-thread",
      agentPath: "/root/worker",
      model: "synthetic-model",
      reasoningEffort: "high",
      ...payload,
    }),
    ...row,
  };
}

function summaryText(projection) {
  return projection.blocks.map((block) => block.text).join("\n");
}

for (const [kind, label] of [
  ["started", "已启动"],
  ["interacted", "交互"],
  ["interrupted", "已中断"],
  ["completed", "已完成"],
]) {
  test(`subAgentActivity ${kind} 显示活动、目标与模型信息，kind 不伪装为状态`, () => {
    const projection = projectSqliteRow("thread_items", activityRow({ kind }));
    assert.equal(projection.title, "子代理活动");
    assert.equal(projection.actor, "子代理");
    assert.deepEqual(projection.subagentActivity, {
      id: "activity-one",
      kind,
      label,
      agentThreadId: "child-thread",
      agentPath: "/root/worker",
      model: "synthetic-model",
      reasoningEffort: "high",
    });
    assert.equal(projection.status, "");
    assert.equal(projection.warning, "");
    assert.deepEqual(projection.fields, []);
    assert.ok(projection.blocks.every((block) => block.kind === "plain"));
    assert.match(summaryText(projection), new RegExp(`${label} /root/worker`));
    assert.match(summaryText(projection), /子代理线程：child-thread/);
    assert.match(summaryText(projection), /活动 ID：activity-one/);
  });
}

test("旧 subAgentActivity 缺少或为空的模型字段可正常展示，推理强度接受新字符串", () => {
  const row = activityRow({ model: undefined, reasoningEffort: undefined });
  const legacy = projectSqliteRow("thread_items", row);
  assert.equal(legacy.title, "子代理活动");
  assert.equal(legacy.subagentActivity.label, "已启动");
  assert.equal(legacy.subagentActivity.model, null);
  assert.equal(legacy.subagentActivity.reasoningEffort, null);
  assert.doesNotMatch(summaryText(legacy), /模型：|推理强度：/);
  assert.equal(legacy.warning, "");
  const nullable = projectSqliteRow(
    "thread_items",
    activityRow({ model: null, reasoningEffort: null }),
  );
  assert.equal(nullable.subagentActivity.model, null);
  assert.equal(nullable.subagentActivity.reasoningEffort, null);
  const future = projectSqliteRow(
    "thread_items",
    activityRow({ reasoningEffort: "future-effort" }),
  );
  assert.equal(future.subagentActivity.reasoningEffort, "future-effort");
  assert.match(summaryText(future), /推理强度：future-effort/);
});

test("未知活动及原型链键作为原始字段保留，不读取继承的映射值", () => {
  for (const kind of [
    "futureActivity",
    "constructor",
    "toString",
    "__proto__",
  ]) {
    const projection = projectSqliteRow("thread_items", activityRow({ kind }));
    assert.equal(
      projection.subagentActivity.label,
      kind,
      `未知 kind ${kind} 应按原文显示`,
    );
    assert.equal(projection.status, "");
    assert.equal(projection.subagentActivity.kind, kind);
    assert.deepEqual(projection.fields, []);
    assert.ok(summaryText(projection).startsWith(`${kind} /root/worker`));
  }
});

test("子代理路径与模型中的 HTML、Markdown 和协议字符串保留为活动数据及纯文本摘要", () => {
  const values = {
    id: "<script>activity</script>",
    agentThreadId: "javascript:synthetic()",
    agentPath: "**worker** ![image](https://example.invalid/private.png)",
    model: "<img src=https://example.invalid/model.png>",
    reasoningEffort: "[unsafe](data:text/html,synthetic)",
  };
  const projection = projectSqliteRow("thread_items", activityRow(values));
  assert.deepEqual(projection.subagentActivity, {
    ...values,
    kind: "started",
    label: "已启动",
  });
  assert.deepEqual(projection.fields, []);
  assert.ok(projection.blocks.every((block) => block.kind === "plain"));
  for (const value of Object.values(values))
    assert.ok(summaryText(projection).includes(value));
});

test("结构化的非文本子代理字段不执行转换，原始 SQLite 行及 rawValue 不变", () => {
  const row = Object.freeze(
    activityRow({ model: { unexpected: true }, reasoningEffort: ["high"] }),
  );
  const before = JSON.stringify(row);
  const projection = projectSqliteRow("thread_items", row);
  const entry = projectSqliteTimelineRow(row, 7, "synthetic-revision");
  assert.equal(projection.subagentActivity.model, null);
  assert.equal(projection.subagentActivity.reasoningEffort, null);
  assert.doesNotMatch(
    summaryText(projection),
    /\[object Object\]|模型：|推理强度：/,
  );
  assert.equal(entry.title, "子代理活动");
  assert.deepEqual(entry.subagentActivity, projection.subagentActivity);
  assert.strictEqual(entry.rawValue, row);
  assert.equal(JSON.stringify(row), before);
});

test("payload.type 优先于不一致的 SQLite item_type，不丢失真实的子代理内容", () => {
  const row = activityRow({}, { item_type: "agentMessage" });
  const projection = projectSqliteRow("thread_items", row);
  assert.equal(projection.title, "子代理活动");
  assert.equal(projection.actor, "子代理");
  assert.equal(projection.subagentActivity.agentPath, "/root/worker");
  assert.deepEqual(projection.fields, []);
});

test("subAgentActivity 的 item_json 损坏时显示警告且保留原始行", () => {
  const row = activityRow({}, { item_json: "{broken-subagent" });
  const projection = projectSqliteRow("thread_items", row);
  const entry = projectSqliteTimelineRow(row, 9);
  assert.match(projection.warning, /JSON 格式损坏/);
  assert.equal(projection.subagentActivity, undefined);
  assert.equal(projection.blocks[0].kind, "plain");
  assert.match(projection.blocks[0].text, /原始行仍可查看/);
  assert.strictEqual(entry.rawValue, row);
  assert.equal(entry.rawValue.item_json, "{broken-subagent");
});

test("整合时间线按 turn_id 归入同轮并复用 SQLite 子代理活动投影", () => {
  const row = activityRow({
    kind: "completed",
    model: undefined,
    reasoningEffort: undefined,
  });
  const result = buildUnifiedTimeline({
    entries: parseRolloutText(
      JSON.stringify({
        type: "turn_context",
        payload: { turn_id: "turn-one" },
      }),
    ),
    sources: [
      {
        database: "thread_history_1.sqlite",
        available: true,
        tables: [{ table: "thread_items", available: true, rows: [row] }],
      },
    ],
    rolloutComplete: true,
    historyComplete: true,
  });
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].turnId, "turn-one");
  const event = result.groups[0].events.find(
    (event) => event.source === "sqlite",
  );
  assert.equal(event.entry.title, "子代理活动");
  assert.equal(event.entry.subagentActivity.label, "已完成");
  assert.equal(event.entry.subagentActivity.agentThreadId, "child-thread");
  assert.equal(event.entry.subagentActivity.agentPath, "/root/worker");
  assert.deepEqual(event.entry.fields, []);
  assert.ok(event.entry.contentParts.every((part) => part.kind === "plain"));
  assert.match(event.entry.contentParts[0].text, /已完成 \/root\/worker/);
  assert.strictEqual(event.entry.rawValue, row);
});

test("长代理路径和缺失活动类型仍保留完整可复制摘要，不转成配置字段", () => {
  const agentPath = `/root/${"worker".repeat(3000)}`;
  const projection = projectSqliteRow(
    "thread_items",
    activityRow({ agentPath, kind: { unexpected: true } }),
  );
  assert.equal(projection.subagentActivity.kind, null);
  assert.equal(projection.subagentActivity.label, "未知活动");
  assert.equal(projection.subagentActivity.agentPath, agentPath);
  assert.ok(summaryText(projection).includes(agentPath));
  assert.deepEqual(projection.fields, []);
  assert.ok(projection.blocks.every((block) => block.kind === "plain"));
});
