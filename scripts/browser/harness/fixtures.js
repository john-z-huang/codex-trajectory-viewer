import { zstdCompressSync } from "node:zlib";
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { history, thread } from "../../../apps/server/test/support/history.js";

export const TARGET_SESSION_TITLE = "CLI smoke detail target";

function collaboration(id) {
  return {
    type: "collabAgentToolCall",
    id,
    tool: "sendInput",
    status: "completed",
    senderThreadId: "parent",
    receiverThreadIds: ["child"],
    agentsStates: {},
  };
}

function workerInteraction(turn) {
  // 父子没有共享调用 ID。四次回发分属不同组，只有中间的进度说明覆盖父侧交互。
  const items = Array.from({ length: 9 }, (_, index) =>
    index % 2
      ? {
          type: "subAgentActivity",
          id: "reply-" + index,
          kind: "interacted",
          agentThreadId: "temporary",
        }
      : {
          type: "agentMessage",
          id: "progress-" + index,
          phase: "commentary",
          text: "合成进度 " + index,
        },
  );
  return {
    data: [
      {
        ...turn,
        rootTurnId: "earlier",
        items,
        itemTimes: { "progress-4": { startedAtMs: 220, completedAtMs: 250 } },
      },
    ],
    nextCursor: null,
  };
}

function linkedTurnHistory(sessions) {
  const client = history(sessions);
  const request = client.request;
  client.request = async (method, params) => {
    const result = await request(method, params);
    if (params.threadId === "temporary-older" && method === "thread/goal/get")
      return { goal: null };
    if (params.threadId === "temporary" && method === "thread/attachment/list")
      return {
        data: [
          {
            id: "attachment-84",
            attachmentType: "test",
            identityKey: "synthetic",
            payload: false,
            createdAt: 0,
          },
        ],
        nextCursor: null,
      };
    if (
      method === "thread/items/list" &&
      params.threadId === "child" &&
      params.turnId === "child-a" &&
      !result.nextCursor
    ) {
      // 分页子会话从条目接口取活动。关联调用位于长组第二项，两端组首 ID 不同。
      const activities = [
        collaboration("child-first"),
        { ...collaboration("delegate"), tool: "spawnAgent" },
        {
          ...collaboration("child-reply"),
          tool: "sendMessage",
          senderThreadId: "child",
          receiverThreadIds: ["parent"],
        },
        ...Array.from({ length: 11 }, (_, i) => collaboration("more-" + i)),
      ];
      return {
        ...result,
        data: [
          ...result.data,
          ...activities.map((item) => ({ turnId: params.turnId, item })),
        ],
      };
    }
    if (method !== "thread/turns/list") return result;
    const turn = result.data[0];
    if (params.threadId === "temporary-older") return workerInteraction(turn);
    if (params.threadId === "temporary") {
      if (params.cursor)
        turn.itemTimes = {
          "earlier-worker": { startedAtMs: 231, completedAtMs: 232 },
        };
      turn.items = [
        ...turn.items,
        ...(params.cursor
          ? []
          : [
              {
                type: "hookPrompt",
                id: "hook-86",
                fragments: [{ hookRunId: "run-86", text: "只读钩子正文" }],
              },
              {
                type: "userMessage",
                id: "context-86",
                content: [
                  {
                    type: "text",
                    text: "<INSTRUCTIONS>合成指令</INSTRUCTIONS><environment_context>合成环境</environment_context>合成正文",
                  },
                  {
                    type: "skill",
                    name: "demo-skill",
                    path: "/synthetic/skill",
                  },
                ],
              },
              {
                type: "dynamicToolCall",
                id: "skills-86",
                tool: "skills/list",
                arguments: { cwd: "/synthetic" },
                contentItems: [{ type: "inputText", text: "技能列表结果" }],
              },
              {
                type: "functionCallOutput",
                id: "mcp-86",
                name: "mcpServerStatus/list",
                output: "服务查询结果",
              },
            ]),
        {
          type: "subAgentActivity",
          id: params.cursor ? "earlier-worker" : "latest-worker",
          kind: params.cursor ? "interacted" : "started",
          agentThreadId: params.cursor ? "temporary-older" : "temporary-new",
          agentPath: params.cursor
            ? "/root/older"
            : "/root/synthetic-worker-with-a-long-unbroken-agent-path",
          model: params.cursor ? null : "synthetic-model",
          reasoningEffort: params.cursor ? null : "high",
        },
      ];
      return result;
    }
    if (params.threadId === "parent") {
      const activity = params.cursor
        ? {
            type: "collabAgentToolCall",
            id: "delegate",
            tool: "spawnAgent",
            senderThreadId: "parent",
            receiverThreadIds: ["child"],
            agentsStates: {},
          }
        : {
            type: "subAgentActivity",
            id: "interact",
            kind: "interacted",
            agentThreadId: "child",
          };
      return {
        ...result,
        data: [
          {
            ...turn,
            rootTurnId: params.cursor ? "original" : null,
            items: params.cursor
              ? [
                  ...turn.items,
                  collaboration("parent-first"),
                  activity,
                  { type: "plan", id: "progress", text: "合成计划" },
                  { ...collaboration("wait-child"), tool: "wait" },
                ]
              : [...turn.items, activity],
          },
        ],
      };
    }
    if (params.threadId !== "child") return result;
    // 子会话按倒序分页。首屏、较早两页的关联不同，旧记录不含根轮次。
    if (!params.cursor)
      return {
        data: [{ ...turn, id: "child-new", rootTurnId: "latest" }],
        nextCursor: "child-b",
      };
    if (params.cursor === "child-b")
      return {
        data: [{ ...turn, id: "child-b", rootTurnId: "original" }],
        nextCursor: "child-a",
      };
    return {
      data: [
        { ...turn, id: "legacy", rootTurnId: null },
        { ...turn, id: "child-a", rootTurnId: "original" },
      ],
      nextCursor: null,
    };
  };
  return client;
}
export async function createSyntheticFixtures(tempRoot) {
  const file = path.join(tempRoot, "app-server-threads.json");
  await writeFile(
    file,
    JSON.stringify([
      thread("parent", { name: TARGET_SESSION_TITLE, updatedAt: 1700000005 }),
      thread("child", {
        parentThreadId: "parent",
        cwd: "/synthetic/unpinned-worktree",
        preview: "",
        source: {
          subAgent: { thread_spawn: { parent_thread_id: "parent", depth: 1 } },
        },
        agentRole: "worker",
        name: "CLI smoke child",
        historyMode: "paginated",
      }),
      thread("guardian", {
        name: "Guardian review",
        parentThreadId: "parent",
        source: { subAgent: { other: "guardian" } },
        cwd: "/synthetic/review",
      }),
      thread("archived", { archived: true }),
    ]),
  );
  const sessions = JSON.parse(await readFile(file, "utf8"));
  const home = path.join(tempRoot, "compat-home");
  const rollout = path.join(home, "sessions", "temporary.jsonl");
  await mkdir(path.dirname(rollout), { recursive: true });
  const rows = [
    ["session_meta", { id: "temporary" }],
    [
      "event_msg",
      {
        type: "item_completed",
        item: { type: "AgentMessage", id: "nested-example" },
      },
    ],
    [
      "response_item",
      {
        type: "message",
        role: "developer",
        content: [{ type: "input_text", text: "首轮前合成指令" }],
      },
    ],
    ["event_msg", { type: "task_started", turn_id: "latest" }],
    [
      "response_item",
      {
        type: "custom_tool_call",
        call_id: "local-skills",
        name: "synthetic_lookup",
        input: "合成调用输入",
      },
    ],
    [
      "response_item",
      {
        type: "message",
        role: "system",
        content: [
          { type: "input_text", text: "轮次内合成指令" },
          {
            type: "input_text",
            text: "<skills_instructions>\n## Skills\n### Available skills\n- sample: (file: /demo/sample/SKILL.md)\n</skills_instructions>",
          },
          {
            type: "input_text",
            text: "<tools>\nDeferred tool namespaces:\n- mcp__demo: 合成命名空间\n- plain_tool: 其他工具\n</tools>",
          },
          {
            type: "input_text",
            text: "<tools>\nAdded deferred tool namespaces:\n- mcp__demo_probe: 增量工具\n</tools>",
          },
        ],
      },
    ],
    ["turn_context", { turn_id: "latest", cwd: "/synthetic/world" }],
    [
      "world_state",
      {
        full: false,
        state: {
          permissions: { mode: "synthetic-readonly" },
          tools: { mcp__demo_probe: "增量工具", mcp__obsolete: null },
          skills: [{ name: "example-skill" }],
        },
      },
    ],
    [
      "token_usage_record",
      {
        usage: { input_tokens: 3100, output_tokens: 38, total_tokens: 3138 },
        turn_token_usage: { total_tokens: 7777 },
      },
    ],
    [
      "response_item",
      {
        type: "custom_tool_call_output",
        call_id: "local-skills",
        output: [{ type: "input_text", text: '{"result":"合成工具返回值"}' }],
      },
    ],
    [
      "response_item",
      {
        type: "function_call",
        name: "skills/list",
        call_id: "local-skills",
        arguments: JSON.stringify({ query: "合成技能参数" }),
      },
    ],
    [
      "response_item",
      {
        type: "tool_search_call",
        name: "mcpServerStatus/list",
        call_id: "local-mcp",
        arguments: "{}",
      },
    ],
    [
      "event_msg",
      { type: "task_complete", turn_id: "latest", duration_ms: 123 },
    ],
  ];
  await writeFile(
    rollout + ".zst",
    zstdCompressSync(
      Buffer.from(
        rows
          .map(([type, payload]) => JSON.stringify({ type, payload }))
          .join("\n") + "\n",
      ),
    ),
  );
  const extra = thread("temporary", {
    path: rollout,
    cwd: "/synthetic/other",
    name: "Temporary conversation",
  });
  // 两个空预览代理没有派生索引，只能从首屏和前一页的活动中发现。
  const workers = ["new", "older"].map((name) =>
    thread("temporary-" + name, {
      cwd: extra.cwd,
      preview: "",
      name: "Temporary worker " + name,
      parentThreadId: extra.id,
      source: { subAgent: { other: "worker" } },
    }),
  );
  const configDir = path.join(tempRoot, "viewer-config");
  await mkdir(configDir, { recursive: true });
  await writeFile(
    path.join(configDir, "pinned-projects.json"),
    JSON.stringify({
      pinnedProjects: ["/synthetic/project", "/synthetic/review"],
    }),
  );
  return {
    sessions,
    configDir,
    client: linkedTurnHistory([...sessions, extra, ...workers]),
    home,
    sourceFiles: [file, rollout + ".zst"],
  };
}
export async function sourceHashes(files) {
  return Promise.all(
    files.map(async (file) =>
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
    ),
  );
}
