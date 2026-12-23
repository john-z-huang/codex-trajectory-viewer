export const thread = (id = "parent", extra = {}) => ({
  id,
  sessionId: "same-tree",
  preview: "合成会话 " + id,
  cwd: "/synthetic/project",
  source: "cli",
  createdAt: 1700000000,
  updatedAt: 1700000001,
  model: "synthetic",
  status: { type: "notLoaded" },
  historyMode: "legacy",
  parentThreadId: null,
  turns: [],
  ...extra,
});
export function history(
  threads = [
    thread(),
    thread("child", {
      parentThreadId: "parent",
      agentNickname: "助手",
      agentRole: "worker",
      historyMode: "paginated",
    }),
    thread("archive", { archived: true }),
  ],
) {
  const calls = [];
  const items = [
    {
      type: "userMessage",
      id: "in",
      content: [{ type: "text", text: "**合成问题**" }],
    },
    {
      type: "commandExecution",
      id: "cmd",
      command: "echo synthetic",
      status: "completed",
      aggregatedOutput: "synthetic output",
      exitCode: 0,
      startedAtMs: 1000,
      completedAtMs: 1100,
      durationMs: 100,
    },
    {
      type: "mcpToolCall",
      id: "tool",
      tool: "lookup",
      server: "fixture",
      arguments: { q: "question" },
      result: { content: [{ type: "text", text: "**合成工具结果**" }] },
      status: "completed",
      startedAtMs: 1050,
      completedAtMs: 1150,
    },
    { type: "futureActivity", id: "unknown", value: 12 },
    { type: "agentMessage", id: "out", text: "合成回复" },
  ];
  const page = (data, nextCursor = null) => ({ data, nextCursor });
  return {
    calls,
    items,
    async request(method, p) {
      calls.push({ method, p });
      const target = threads.find((t) => t.id === p.threadId);
      switch (method) {
        case "thread/list": {
          const rows = threads.filter(
            (t) =>
              !!t.archived === p.archived && (!p.cwd || p.cwd.includes(t.cwd)),
          );
          // 模拟官方列表：无预览的活动线程只随关系查询返回，普通列表不带审查父 ID。
          if (p.ancestorThreadId)
            return page(
              rows.filter(
                (t) =>
                  t.source?.subAgent?.thread_spawn?.parent_thread_id ===
                  p.ancestorThreadId,
              ),
            );
          return page(
            rows
              .filter((t) => t.archived || t.preview)
              .map((t) =>
                t.source?.subAgent?.other === "guardian"
                  ? { ...t, parentThreadId: null }
                  : t,
              ),
          );
        }
        case "thread/read":
          return { thread: target };
        case "thread/goal/get":
          return {
            goal: {
              threadId: p.threadId,
              objective: "只读验证",
              tokensUsed: 0,
              status: "active",
              tokenBudget: null,
              timeUsedSeconds: 0,
              createdAt: 1,
              updatedAt: 2,
            },
          };
        case "thread/attachment/list":
          return page([]);
        case "thread/turns/list": {
          const full = p.itemsView === "full";
          const turn = {
            id: p.cursor ? "earlier" : "latest",
            status: "completed",
            itemsView: p.itemsView,
            startedAt: 1,
            completedAt: 2,
            durationMs: 1000,
            items: full
              ? p.cursor
                ? [{ type: "agentMessage", id: "first", text: "较早的历史" }]
                : items
              : [],
          };
          return page([turn], !p.cursor && full ? "older" : null);
        }
        case "thread/items/list":
          return page(
            (p.cursor ? items.slice(1) : items.slice(0, 1)).map((item) => ({
              turnId: p.turnId,
              item,
            })),
            p.cursor ? null : "next",
          );
        default:
          throw Error("禁止的操作 " + method);
      }
    },
  };
}
