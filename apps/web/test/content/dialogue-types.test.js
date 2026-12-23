import assert from "node:assert/strict";

import { test, before, after } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { dialogueTypes } from "../../src/lib/dialogue-types.ts";
import { labels, prepend } from "../../src/lib/history.ts";

const samples = {
  userMessage: [
    { content: [{ type: "text", text: "原始用户正文" }] },
    "原始用户正文",
  ],
  hookPrompt: [
    { fragments: [{ hookRunId: "hook-id", text: "只读钩子" }] },
    "只读钩子",
  ],
  agentMessage: [{ text: "助手正文" }, "助手正文"],
  functionCallOutput: [
    { namespace: "history", name: "skills/list", output: "技能结果" },
    "技能结果",
  ],
  plan: [{ text: "计划正文" }, "计划正文"],
  reasoning: [{ summary: ["摘要"], content: ["可见推理"] }, "可见推理"],
  commandExecution: [
    { command: "echo example", aggregatedOutput: "仅显示" },
    "仅显示",
  ],
  fileChange: [{ changes: [{ path: "file.md", diff: "+patch" }] }, "+patch"],
  mcpToolCall: [
    {
      server: "demo",
      tool: "resources/list",
      arguments: { scope: "本地" },
      result: {
        content: [{ type: "text", text: "结果正文" }],
        structuredContent: { source: "结构化值" },
      },
    },
    "结构化值",
  ],
  dynamicToolCall: [
    {
      namespace: "discovery",
      tool: "mcpServerStatus/list",
      arguments: { limit: 3 },
      contentItems: [{ type: "inputText", text: "可用服务" }],
    },
    "可用服务",
  ],
  collabAgentToolCall: [
    { tool: "sendInput", receiverThreadIds: ["worker-id"] },
    "worker-id",
  ],
  subAgentActivity: [
    { agentThreadId: "child-id", kind: "started" },
    "child-id",
  ],
  webSearch: [{ query: "搜索示例" }, "搜索示例"],
  imageView: [{ path: "local.png" }, "local.png"],
  imageGeneration: [{ fileId: "file-43" }, "file-43"],
  sleep: [{ durationMs: 345 }, "等待时间"],
  enteredReviewMode: [{ review: "审查任务" }, "审查任务"],
  exitedReviewMode: [{ review: "审查结论" }, "审查结论"],
  contextCompaction: [{}, "此处发生了上下文压缩"],
};
test("各历史类型均有渲染样本", () =>
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(labels).sort()));
let vite, ActivityCard, DialogueTypes;
before(async () => {
  vite = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  ({ ActivityCard } = await vite.ssrLoadModule(
    "/src/components/session-detail/ActivityCard.tsx",
  ));
  ({ DialogueTypes } = await vite.ssrLoadModule(
    "/src/components/session-detail/DialogueTypes.tsx",
  ));
});
after(() => vite.close());
function card(item) {
  return renderToStaticMarkup(
    React.createElement(ActivityCard, { item, timed: item, jump() {} }),
  );
}
test("所有可回放条目在未展开 JSON 时已有正文", () => {
  for (const [type, [data, expected]] of Object.entries(samples)) {
    const item = { id: "item-" + type, type, ...data };
    const original = structuredClone(item);
    const html = card(item);
    assert.ok(html.includes(expected), type);
    assert.ok(html.includes(labels[type]));
    assert.ok(!html.includes("&quot;type&quot;: &quot;" + type + "&quot;"));
    assert.deepEqual(item, original);
  }
  const mcp = card({ type: "mcpToolCall", ...samples.mcpToolCall[0] });
  assert.match(mcp, /demo .*resources\/list.*本地.*结果正文.*结构化值/s);
  assert.match(
    card({ type: "dynamicToolCall", ...samples.dynamicToolCall[0] }),
    /discovery .*mcpServerStatus\/list.*limit.*可用服务/s,
  );
});
test("指令、世界状态、正文和技能引用保持顺序，媒体不触发请求", () => {
  const content = [
    {
      type: "text",
      text: "<INSTRUCTIONS>**只读**</INSTRUCTIONS><environment_context>cwd</environment_context>**问题**",
    },
    { type: "skill", name: "demo", path: "/skill" },
    { type: "image", url: "https://example.invalid/test" },
  ];
  const html = card({ type: "userMessage", content });
  assert.match(
    html,
    /指令与上下文.*\*\*只读\*\*.*环境与世界状态.*cwd.*用户正文.*<strong>问题<\/strong>.*技能引用.*demo.*图片/s,
  );
  assert.doesNotMatch(html, /<img|<audio/);
  const {
    groups: [items, inputs],
  } = dialogueTypes([
    { items: [{ type: "userMessage", content }, { type: "future" }] },
  ]);
  assert.equal(items.counts.get("future"), 1);
  assert.equal(inputs.counts.get("skill"), 1);
});
test("加载失败、部分历史、去重和跨线程保护", () => {
  const page = {
    thread: { id: "one" },
    itemsRevision: "r",
    nextCursor: "next",
    turns: [{ id: "new", items: [{ type: "plan" }] }],
  };
  const show = (detail, props = {}) =>
    renderToStaticMarkup(
      React.createElement(DialogueTypes, { detail, ...props }),
    );
  assert.match(show(page), /尚未读完/);
  assert.match(show(page, { pageError: "网络失败" }), /查询失败，无法确认/);
  assert.doesNotMatch(show(page, { pageError: "失败" }), /当前会话没有该内容/);
  const older = {
    ...page,
    nextCursor: null,
    turns: [{ id: "old", items: [{ type: "hookPrompt" }] }, ...page.turns],
  };
  const all = prepend(page, older, new Set(["next"]));
  assert.match(show(all), /data-dialogue-type="hookPrompt" data-count="1"/);
  assert.match(show(all), /data-dialogue-type="plan" data-count="1"/);
  for (const localHistory of [
    undefined,
    ...["complete", "partial", "unavailable"].map((status) => ({
      status,
      records: [],
      reason: status === "complete" ? "" : "索引诊断详情",
    })),
  ]) {
    const html = show({ ...all, localHistory });
    assert.equal(typeValue(html, "sleep"), "当前会话没有该内容");
    assert.equal(typeValue(html, "plan"), "1 项");
    const state = localHistory?.status;
    const unavailable = {
      partial: "仅部分可读，待确认",
      unavailable: "本地读取失败",
    };
    assert.equal(
      typeValue(html, "skills"),
      state ? (unavailable[state] ?? "未发现相关查询记录") : "本地补充已关闭",
    );
    if (localHistory)
      assert.equal(
        typeValue(html, "function_call"),
        unavailable[state] ?? "本地历史中未发现该类型记录",
      );
    else assert.match(html, /本地补充已关闭/);
    assert.doesNotMatch(html, /索引诊断详情/);
  }
  for (const props of [
    {},
    { loading: true },
    { cancelled: true },
    { pageError: "失败" },
  ]) {
    const html = show(page, props);
    assert.equal(typeValue(html, "plan"), "1 项");
    assert.equal(
      typeValue(html, "sleep"),
      props.pageError ? "读取失败" : "待确认",
    );
  }
  assert.throws(
    () => prepend(page, { ...older, thread: { id: "two" } }, new Set()),
    /历史已变化/,
  );
});

test("重点记录不从普通文本或技能引用推断查询", () => {
  const items = [
    {
      type: "userMessage",
      content: [
        { type: "text", text: "<world_state>cwd</world_state>skills/list" },
        { type: "skill", name: "skills/list" },
      ],
    },
    { type: "functionCallOutput", name: "list_mcp_resources" },
    { type: "hookPrompt" },
  ];
  const counts = dialogueTypes([{ items }]).focus.counts;
  assert.deepEqual(Object.fromEntries(counts), {
    instructions: 1,
    skillCatalog: 0,
    mcpCatalog: 0,
    skills: 0,
    catalogSearch: 0,
    mcp: 1,
    world: 1,
  });
});

test("本地记录保留角色和纯文本，分页不混用不同文件版本", () => {
  const item = {
    type: "localHistory",
    id: "local:one:2",
    recordType: "response_item",
    event: "message",
    sequence: 2,
    raw: {
      payload: {
        role: "developer",
        content: [{ type: "input_text", text: "<script>**合成**</script>" }],
      },
    },
  };
  assert.match(
    card(item),
    /本地 JSONL.*developer.*&lt;script&gt;\*\*合成\*\*&lt;\/script&gt;/s,
  );
  const page = {
    thread: { id: "one" },
    turns: [],
    localHistory: { status: "complete", records: [item], revision: "a" },
  };
  const older = {
    ...page,
    localHistory: { ...page.localHistory, records: [{ ...item, sequence: 1 }] },
  };
  const merged = prepend(page, older, new Set());
  assert.deepEqual(
    merged.localHistory.records.map((r) => r.sequence),
    [1, 2],
  );
  assert.equal(
    dialogueTypes([], merged.localHistory.records).focus.counts.get(
      "instructions",
    ),
    2,
  );
  older.localHistory.revision = "b";
  assert.throws(() => prepend(page, older, new Set()), /本地历史已变化/);
  older.localHistory = { status: "unavailable", reason: "不可读", records: [] };
  assert.equal(prepend(page, older, new Set()).localHistory.status, "partial");
});

test("本地卡片按角色、调用、运行状态和用量分区，保留原文", () => {
  const show = (event, data) =>
    card({
      type: "localHistory",
      event,
      recordType: "response_item",
      sequence: 3,
      raw: { payload: { type: event, ...data } },
    });
  const cmd = show("function_call", {
    name: "exec_command",
    arguments: JSON.stringify({
      cmd: "echo <tag>",
      cwd: "/demo",
      enabled: false,
    }),
  });
  assert.match(
    cmd,
    /exec_command.*调用参数.*history-command.*echo &lt;tag&gt;.*工作目录.*\/demo.*已启用.*否/s,
  );
  assert.doesNotMatch(cmd, /&quot;cmd&quot;/);
  const result = show("custom_tool_call_output", {
    output: [
      { type: "input_text", text: '{"name":"合成结果","status":0}' },
      { type: "input_text", text: "<img src=x>" },
    ],
  });
  assert.match(result, /工具结果.*名称.*合成结果.*状态.*0.*&lt;img src=x&gt;/s);
  assert.match(
    show("world_state", {
      full: true,
      state: { permissions: { mode: "secret-mode" }, tools: [] },
    }),
    /世界状态.*完整快照.*权限.*1 项.*工具.*空列表/s,
  );
  assert.doesNotMatch(
    show("reasoning", { encrypted_content: "secret-data" }),
    /secret-data/,
  );
  assert.match(
    show("token_count", {
      info: {
        last_token_usage: { input_tokens: 2100, total_tokens: 2356 },
        total_token_usage: { total_tokens: 7890 },
      },
    }),
    /输入.*2,100.*合计.*2,356.*会话累计/s,
  );
  assert.match(
    show("message", {
      role: "developer",
      content: [
        {
          type: "input_text",
          text: "<command_sessions>合成通知</command_sessions>",
        },
      ],
    }),
    /开发者指令.*命令会话.*合成通知/s,
  );
  assert.match(
    show("message", {
      role: "assistant",
      content: [{ type: "output_text", text: "**合成回复**" }],
    }),
    /<strong>合成回复<\/strong>/,
  );
  assert.match(
    show("unknown", { extra: false, empty: null }),
    /extra.*否.*empty.*未设置/s,
  );
});

test("本地结果区分 JSON 行、混合日志、空结果与可见推理", () => {
  const show = (event, data) =>
    card({ type: "localHistory", event, raw: { payload: data } });
  const output = (value) => show("function_call_output", { output: value });
  const lines = ['{"query":"甲"}', '{"result":"乙"}'].join("\n");
  assert.match(output(lines), /查询.*甲.*结果.*乙/s);
  assert.match(output(lines + "\n完成"), /&quot;query&quot;.*完成/s);
  assert.match(output([]), /内容为空/);
  assert.match(
    show("reasoning", {
      summary: [{ type: "summary_text", text: "摘要样例" }],
      encrypted_content: "opaque",
    }),
    /推理摘要.*摘要样例.*加密内容/s,
  );
  assert.match(show("event", { result: '{"query":"折叠"}' }), /结果 · 1 项/);
  assert.match(
    show("task_complete", { completed_at: 1700000000 }),
    /结束时间.*2023/s,
  );
});

function typeValue(html, key) {
  return html
    .split('data-dialogue-type="' + key + '"')[1]
    ?.split("</div>")[0]
    .split("<dd>")[1]
    ?.split("</dd>")[0];
}
test("关联原文补足查询证据，同一官方条目和原文只计一次", () => {
  const call = (name) => ({
    event: "function_call",
    raw: { payload: { name } },
  });
  const detail = {
    thread: { id: "one" },
    localHistory: { status: "complete", records: [], revision: "r" },
    turns: [
      {
        id: "new",
        items: [
          { id: "x", type: "plan" },
          { id: "m", type: "mcpToolCall", tool: "tools/list" },
          {
            id: "u",
            type: "userMessage",
            content: [{ type: "text", text: "body" }],
          },
        ],
        matchedRecords: { x: [call("skills/list")], m: [call("tools/list")] },
      },
    ],
  };
  const failed = {
    thread: detail.thread,
    turns: [],
    localHistory: { status: "unavailable", records: [], reason: "读取失败" },
  };
  const merged = prepend(detail, failed, new Set());
  assert.equal(merged.localHistory.status, "partial");
  assert.equal(
    prepend(failed, failed, new Set()).localHistory.status,
    "unavailable",
  );
  const later = {
    ...failed,
    localHistory: { ...failed.localHistory, reason: "缺少前页本地历史版本" },
  };
  assert.equal(
    prepend(merged, later, new Set()).localHistory.reason,
    "读取失败",
  );
  assert.equal(
    prepend(failed, later, new Set()).localHistory.reason,
    "读取失败",
  );
  const recovered = prepend(failed, detail, new Set());
  assert.equal(recovered.localHistory.status, "partial");
  assert.equal(recovered.localHistory.revision, "r");
  assert.equal(recovered.turns.length, 1);
  const html = renderToStaticMarkup(
    React.createElement(DialogueTypes, { detail: merged }),
  );
  for (const key of ["skills", "mcp", "text", "plan"])
    assert.equal(typeValue(html, key), "1 项", key);
  assert.equal(typeValue(html, "function_call"), "2 项");
  assert.equal(typeValue(html, "message"), "仅部分可读，待确认");
  assert.equal(typeValue(html, "sleep"), "当前会话没有该内容");
  assert.match(html, /本地补充部分可用/);
});

test("完成事件与原始类型分别计数，关联方法去重且查询能力可见", () => {
  const completed = (type, tool) => ({
    type: "localHistory",
    event: "item_completed",
    raw: { payload: { item: { type, tool } } },
  });
  const records = [
    completed("AgentMessage"),
    completed("CommandExecution"),
    completed("ContextCompaction"),
    { event: "compacted" },
    completed("McpToolCall", "ordinary"),
    completed("DynamicToolCall", "skills/list"),
  ];
  const turns = [
    {
      items: [{ id: "m", type: "mcpToolCall", tool: "resources/list" }],
      matchedRecords: { m: [completed("McpToolCall", "resources/list")] },
    },
  ];
  const detail = { turns, localHistory: { status: "complete", records } };
  const html = renderToStaticMarkup(
    React.createElement(DialogueTypes, { detail }),
  );
  for (const key of [
    "agent_message",
    "local_shell_call",
    "context_compaction",
    "compaction",
  ])
    assert.equal(typeValue(html, key), "本地历史中未发现该类型记录");
  for (const key of [
    "AgentMessage",
    "CommandExecution",
    "ContextCompaction",
    "skills",
    "mcp",
  ])
    assert.equal(typeValue(html, key), "1 项", key);
  assert.equal(typeValue(html, "McpToolCall"), "2 项");
  assert.equal(typeValue(html, "item_completed"), "6 项");
  assert.match(html, /相关完成条目 · AgentMessage 1 项/);
  assert.match(html, /相关记录 · compacted 1 项/);
  assert.match(html, /暂未支持该类型查询/);
  assert.match(html, /历史接口未提供该内容/);
});

test("消息名称与普通 MCP 执行不作为查询证据，明确方法可识别", () => {
  const records = [
    { event: "message", raw: { payload: { name: "skills/list" } } },
    { event: "mcp_tool_call", raw: { payload: { tool: "ordinary" } } },
    { event: "request", raw: { payload: { method: "resources/list" } } },
  ];
  const { focus } = dialogueTypes([], records);
  assert.equal(focus.counts.get("skills"), 0);
  assert.equal(focus.counts.get("mcp"), 1);
});

const injectedSkills = [
  "<skills_instructions>",
  "## Host skills",
  "## Skills",
  "### Skill roots",
  "- `r0` = `/demo/.codex/skills/.system`",
  "- `r1` = `/demo/.agents/skills`",
  "### Available skills",
  "- demo: (file: r0/demo/SKILL.md)",
  "- plugin:example: <script>demo</script> (file: r1/example/SKILL.md)",
  "</skills_instructions>",
].join("\n");
const injectedTools = [
  "<tools>",
  "Deferred tool namespaces:",
  "- mcp__codex_apps__demo: 合成服务",
  "- mcp__local",
  "- other: 其他命名空间",
  "</tools>",
].join("\r\n");
test("增量工具声明和目录检索独立于 MCP 协议调用", () => {
  for (const [prefix, label] of [
    ["Added", "新增"],
    ["Removed", "移除"],
  ]) {
    const item = injectedMessage(
      "developer",
      injectedTools.replace("Deferred", prefix + " deferred"),
    );
    assert.ok(card(item).includes(label + "工具命名空间"));
    assert.equal(
      dialogueTypes([{ items: [item] }]).focus.counts.get("mcpCatalog"),
      1,
    );
  }
  const request = (input, name = "exec") => ({
    type: "localHistory",
    event: "custom_tool_call",
    raw: { payload: { name, input } },
  });
  const search = request(
    "const matches = ALL_TOOLS.filter(t => t.name); text(matches)",
  );
  assert.match(card(search), /原生工具目录检索/);
  const items = [
    search,
    request('text("ALL_TOOLS.filter()")'),
    request("ALL_TOOLS.find(fn)", "other"),
    injectedMessage("user", "ALL_TOOLS.filter()"),
  ];
  const counts = dialogueTypes([{ items }]).focus.counts;
  assert.equal(counts.get("catalogSearch"), 1);
  assert.equal(counts.get("mcp"), 0);
});
function injectedMessage(role, ...texts) {
  return {
    type: "localHistory",
    event: "message",
    id: "local:mock:5",
    sequence: 5,
    raw: {
      payload: {
        role,
        content: texts.map((text) => ({ type: "input_text", text })),
      },
    },
  };
}
test("开发者指令内的技能和服务清单按消息统计，未调用查询，路径和说明按纯文本展示", () => {
  const item = injectedMessage(
    "developer",
    "普通指令",
    injectedSkills,
    "保留权限",
    "<world_state>合成状态</world_state>",
    injectedTools,
  );
  const html = card(item);
  assert.match(
    html,
    /开发者指令 · Skills 2 项 · MCP 命名空间 2 个 · 其他工具 1 个/,
  );
  assert.match(
    html,
    /普通指令.*可用 Skills · 2 项.*Codex 系统.*\/demo\/\.codex\/skills\/\.system\/demo\/SKILL.md.*plugin:example.*&lt;script&gt;demo.*保留权限.*MCP 服务命名空间 · 2 项.*mcp__codex_apps__demo.*mcp__local.*其他工具命名空间 · 1 项/s,
  );
  assert.doesNotMatch(html, /<script>/);
  const focus = dialogueTypes([{ items: [item] }]).focus.counts;
  for (const key of ["instructions", "skillCatalog", "mcpCatalog", "world"])
    assert.equal(focus.get(key), 1);
  for (const key of ["skills", "mcp"]) assert.equal(focus.get(key), 0);
});
test("清单仅识别完整注入区块，不从用户引用、推荐插件或普通命名空间推断 MCP", () => {
  const system = injectedMessage("system", injectedSkills, injectedTools);
  const { focus } = dialogueTypes(
    [],
    [
      system,
      injectedMessage("user", injectedSkills, injectedTools),
      injectedMessage(
        "developer",
        injectedSkills.slice(0, -2),
        injectedTools.replaceAll("mcp__", "local_"),
        "<recommended_plugins>mcp__x</recommended_plugins>",
      ),
    ],
  );
  assert.equal(focus.counts.get("skillCatalog"), 1);
  assert.equal(focus.counts.get("mcpCatalog"), 1);
  assert.match(card(system), /系统指令 · Skills 2 项/);
  assert.doesNotMatch(
    card(injectedMessage("user", injectedTools)),
    /injected-list/,
  );
});
