import * as Effect from "effect/Effect";
import type {
  Thread,
  ThreadListParams,
  ThreadSourceKind,
} from "@codex-trajectory/codex-app-server-protocol/v2";
import { withoutSetupBlocks } from "@codex-trajectory/rollout-preview";
import { CodexClient, HistoryError, type Queries } from "./client.js";

const sources: ThreadSourceKind[] = [
  "cli",
  "vscode",
  "exec",
  "appServer",
  "subAgent",
  "subAgentReview",
  "subAgentCompact",
  "subAgentThreadSpawn",
  "subAgentOther",
  "unknown",
];

function classify(thread: Thread) {
  const source = thread.source;
  const sub =
    typeof source === "object" && "subAgent" in source ? source.subAgent : null;
  const spawn =
    sub && typeof sub === "object" && "thread_spawn" in sub
      ? sub.thread_spawn
      : null;
  const guardian =
    thread.threadSource === "guardian_review" ||
    Boolean(
      sub &&
      typeof sub === "object" &&
      "other" in sub &&
      sub.other === "guardian",
    );
  return { sub, spawn, guardian };
}

function agentIdentity(
  thread: Thread,
  spawn: ReturnType<typeof classify>["spawn"],
  parent: string | null,
) {
  const sourceParent = spawn?.parent_thread_id ?? null;
  return {
    threadId: thread.id,
    parentThreadId: parent,
    sourceParentThreadId: sourceParent,
    conflict: sourceParent !== null && sourceParent !== parent,
    ...profile(thread, spawn),
  };
}
function identity(thread: Thread) {
  const { sub, spawn, guardian } = classify(thread);
  const parentThreadId =
    thread.parentThreadId ?? spawn?.parent_thread_id ?? null;
  const agent =
    !guardian && (parentThreadId || sub || thread.threadSource === "subagent")
      ? agentIdentity(thread, spawn, parentThreadId)
      : null;
  const kind = sub ? "subAgent" : "custom";
  return {
    parentThreadId,
    agent,
    guardian,
    source: typeof thread.source === "string" ? thread.source : kind,
  };
}
function summary(thread: Thread, archived: boolean) {
  const { id, sessionId, preview, cwd } = thread;
  return {
    id: Buffer.from(id).toString("base64url"),
    sessionId: id,
    threadId: id,
    treeId: sessionId,
    title: thread.name?.trim() || withoutSetupBlocks(preview).trim() || id,
    preview,
    cwd,
    projectCwd: cwd,
    timestamp: new Date(thread.createdAt * 1000).toISOString(),
    updatedAt: new Date(thread.updatedAt * 1000).toISOString(),
    filename: id,
    model: thread.model,
    archived,
    tokens_used: null,
    forkedFromId: thread.forkedFromId,
    ...identity(thread),
  };
}
export type Summary = ReturnType<typeof summary>;
export function nextPage(next: string | null, visited: Set<string>) {
  if (next == null) return null;
  if (typeof next !== "string" || !next || visited.has(next))
    throw new HistoryError("分页游标无效或重复，请刷新。");
  visited.add(next);
  return next;
}
// 0.179.0 的实验筛选字段仅在组合层使用，稳定协议的生成文件保持原样。
interface ListScope {
  archived: boolean;
  ancestorThreadId?: string;
}
interface ListedThread {
  thread: Thread;
  archived: boolean;
}
type Threads = Map<string, ListedThread>;

function unavailable(error: unknown) {
  // 关系筛选不受支持或单条元数据不可读时保留原记录。连接故障和超时仍需报告。
  if (error instanceof HistoryError && error.status !== 502) throw error;
  return null;
}

function remember(threads: Threads, thread: Thread, scope: ListScope) {
  if (!thread?.id || typeof thread.id !== "string")
    throw new HistoryError("线程标识无效。");
  const existing = threads.get(thread.id);
  if (!existing) {
    threads.set(thread.id, { thread, archived: scope.archived });
  } else if (
    scope.ancestorThreadId &&
    thread.parentThreadId &&
    !existing.thread.parentThreadId
  ) {
    // 关系查询可能命中普通列表已有的记录。只补直接父级，祖先不一定是父级。
    existing.thread = {
      ...existing.thread,
      parentThreadId: thread.parentThreadId,
    };
  }
}

async function collect(client: Queries, scope: ListScope, threads: Threads) {
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const params: ThreadListParams & ListScope = {
      cursor,
      limit: 100,
      modelProviders: [],
      sourceKinds: scope.ancestorThreadId ? undefined : sources,
      ...scope,
      sortKey: "updated_at",
      sortDirection: "desc",
    };
    const request = client.request("thread/list", params);
    const page = await (scope.ancestorThreadId
      ? request.catch(unavailable)
      : request);
    if (!page) return;
    for (const thread of page.data) remember(threads, thread, scope);
    cursor = nextPage(page.nextCursor, seen);
  } while (cursor);
}

async function readParent(client: Queries, entry: ListedThread) {
  const current = entry.thread;
  const response = await client
    .request("thread/read", {
      threadId: current.id,
      includeTurns: false,
    })
    .catch(unavailable);
  const thread = response?.thread;
  if (thread?.id !== current.id) return;
  entry.thread = {
    ...current,
    parentThreadId:
      thread.parentThreadId ?? classify(thread).spawn?.parent_thread_id ?? null,
    threadSource: thread.threadSource ?? current.threadSource,
  };
}

function queryEach(
  entries: ListedThread[],
  query: (entry: ListedThread) => Promise<void>,
) {
  return Effect.runPromise(
    Effect.forEach(
      entries,
      (entry) =>
        Effect.tryPromise({ try: () => query(entry), catch: (error) => error }),
      { concurrency: 4, discard: true },
    ),
  );
}

async function completeLineage(client: Queries, threads: Threads) {
  // 普通活动列表会省略空预览线程，归档列表没有此限制。两类根都可能有活动后代。
  const roots = [...threads.values()].filter(({ thread }) => {
    const { agent, guardian } = identity(thread);
    return !agent && !guardian;
  });
  await queryEach(roots, ({ thread }) =>
    collect(client, { archived: false, ancestorThreadId: thread.id }, threads),
  );
  // Guardian 不一定在派生关系中。仅在已有来源和关系查询均缺少父 ID 时回读元数据。
  const missing = [...threads.values()].filter(({ thread }) => {
    const { agent, guardian, parentThreadId } = identity(thread);
    return !parentThreadId && (guardian || agent !== null);
  });
  await queryEach(missing, (entry) => readParent(client, entry));
}

export async function discoverSessions(
  source: Queries | string,
): Promise<Summary[]> {
  if (typeof source === "string") {
    const owned = new CodexClient({
      home: source,
      sqliteHome: source,
      binary: process.env.CODEX_BIN,
    });
    try {
      return await discoverSessions(owned);
    } finally {
      await owned.close();
    }
  }
  const threads: Threads = new Map();
  await collect(source, { archived: false }, threads);
  await collect(source, { archived: true }, threads);
  await completeLineage(source, threads);
  return [...threads.values()]
    .map(({ thread, archived }) => summary(thread, archived))
    .sort(
      (a, b) =>
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.threadId.localeCompare(b.threadId),
    );
}

function profile(thread: Thread, spawn: ReturnType<typeof classify>["spawn"]) {
  return {
    agentPath: spawn?.agent_path ?? null,
    nickname: thread.agentNickname ?? spawn?.agent_nickname ?? null,
    role: thread.agentRole ?? spawn?.agent_role ?? null,
    depth: spawn ? spawn.depth : null,
  };
}
