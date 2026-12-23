import * as Effect from "effect/Effect";
import type {
  Thread,
  ThreadListParams,
  ThreadSourceKind,
} from "@codex-trajectory/codex-app-server-protocol/v2";
import { withoutSetupBlocks } from "@codex-trajectory/session-preview";
import { CodexClient, HistoryError, type Queries } from "./client.js";
import { projectScope } from "./project-scope.js";
import { classify, descendants } from "./thread-lineage.js";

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
  const { sub, spawn, guardian, parentThreadId } = classify(thread);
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
export function sessionKey(threadId: string) {
  return Buffer.from(threadId).toString("base64url");
}
export function summary(thread: Thread, archived: boolean | null) {
  const { id, sessionId, preview, cwd } = thread;
  return {
    id: sessionKey(id),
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
export type Summary = ReturnType<typeof summary> & {
  relationsIncomplete?: boolean;
};
export function isRootSession({
  agent,
  guardian,
}: Pick<Summary, "agent" | "guardian">) {
  return !agent && !guardian;
}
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
  cwd?: string[];
  useStateDbOnly?: boolean;
}
export interface DiscoveryOptions {
  cwd?: string[];
  signal?: AbortSignal;
  useStateDbOnly?: boolean;
}
interface ListedThread {
  relationsIncomplete?: boolean;
  thread: Thread;
  archived: boolean;
}
type Threads = Map<string, ListedThread>;

export function unavailable(error: unknown) {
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
  } else if (scope.ancestorThreadId && !existing.thread.parentThreadId) {
    // 关系查询可能命中普通列表已有的记录。只补直接父级，祖先不一定是父级。
    existing.thread = {
      ...existing.thread,
      parentThreadId: classify(thread).parentThreadId,
    };
  }
}

async function walk(
  client: Queries,
  { scope, signal }: { scope: ListScope; signal?: AbortSignal },
  accept: (thread: Thread) => void,
) {
  const seen = new Set<string>();
  const collect = projectScope(scope.cwd, accept);
  let cursor: string | null = null;
  do {
    signal?.throwIfAborted();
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
    if (!page) return false;
    signal?.throwIfAborted();
    for (const thread of page.data) collect(thread);
    cursor = nextPage(page.nextCursor, seen);
  } while (cursor);
  return true;
}

// 固定版本没有目录子串查询。仅在显式搜索时逐页匹配索引，不为未命中项目补查关系。
export async function matchingProjects(
  client: Queries,
  query: string,
  signal: AbortSignal,
) {
  const matches = new Set<string>();
  const term = query.toLocaleLowerCase();
  for (const archived of [false, true]) {
    const scope = { archived, useStateDbOnly: true };
    await walk(client, { scope, signal }, (thread) => {
      const fields = [
        thread.cwd,
        thread.name,
        thread.preview,
        thread.id,
        thread.model,
        thread.agentNickname,
        thread.agentRole,
        thread.parentThreadId,
      ];
      if (
        thread.cwd &&
        fields.some((value) => value?.toLocaleLowerCase().includes(term))
      )
        matches.add(thread.cwd);
    });
  }
  return [...matches];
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
  if (thread?.id !== current.id) {
    entry.relationsIncomplete = true;
    return;
  }
  entry.thread = {
    ...current,
    parentThreadId: classify(thread).parentThreadId,
    threadSource: thread.threadSource ?? current.threadSource,
  };
}

export function queryEach<T>(entries: T[], query: (entry: T) => Promise<void>) {
  return Effect.runPromise(
    Effect.forEach(
      entries,
      (entry) =>
        Effect.tryPromise({ try: () => query(entry), catch: (error) => error }),
      { concurrency: 4, discard: true },
    ),
  );
}

async function completeLineage(
  client: Queries,
  threads: Threads,
  options: DiscoveryOptions,
) {
  // 普通活动列表会省略空预览线程，归档列表没有此限制。两类根都可能有活动后代。
  const roots = [...threads.values()].filter(({ thread }) =>
    isRootSession(identity(thread)),
  );
  await queryEach(roots, async (entry) => {
    const { thread } = entry;
    // cwd 只限定根项目，子代理可在独立工作目录中运行。
    const scope = {
      archived: false,
      ancestorThreadId: thread.id,
      useStateDbOnly: true,
    };
    const candidates: Thread[] = [];
    const complete = await walk(
      client,
      { scope, signal: options.signal },
      (child) => candidates.push(child),
    );
    if (!complete) entry.relationsIncomplete = true;
    for (const child of descendants(thread.id, candidates))
      remember(threads, child, scope);
  });
  // Guardian 不一定在派生关系中。仅在已有来源和关系查询均缺少父 ID 时回读元数据。
  const missing = [...threads.values()].filter(({ thread }) => {
    const { agent, guardian, parentThreadId } = identity(thread);
    return !parentThreadId && (guardian || agent !== null);
  });
  await queryEach(missing, (entry) => {
    options.signal?.throwIfAborted();
    return readParent(client, entry);
  });
}

export async function discoverSessions(
  source: Queries | string,
  options: DiscoveryOptions = {},
): Promise<Summary[]> {
  if (options.cwd?.length === 0) return [];
  if (typeof source === "string") {
    const owned = new CodexClient({
      home: source,
      sqliteHome: source,
      binary: process.env.CODEX_BIN,
    });
    try {
      return await discoverSessions(owned, options);
    } finally {
      await owned.close();
    }
  }
  const threads: Threads = new Map();
  for (const archived of [false, true]) {
    const scope = {
      archived,
      cwd: options.cwd,
      useStateDbOnly: options.cwd ? true : options.useStateDbOnly,
    };
    await walk(source, { scope, signal: options.signal }, (thread) =>
      remember(threads, thread, scope),
    );
  }
  await completeLineage(source, threads, options);
  return [...threads.values()]
    .map(({ thread, archived, relationsIncomplete }) => ({
      ...summary(thread, archived),
      relationsIncomplete,
    }))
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
