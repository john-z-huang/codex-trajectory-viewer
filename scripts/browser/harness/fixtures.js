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

function linkedTurnHistory(sessions) {
  const client = history(sessions);
  const request = client.request;
  client.request = async (method, params) => {
    const result = await request(method, params);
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
  const extra = thread("temporary", {
    cwd: "/synthetic/other",
    name: "Temporary conversation",
  });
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
    client: linkedTurnHistory([...sessions, extra]),
    sourceFiles: [file],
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
