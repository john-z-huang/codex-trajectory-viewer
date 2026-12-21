import type {
  Thread,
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
    !guardian && (parentThreadId || sub)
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
async function collect(
  client: Queries,
  archived: boolean,
  sessions: Map<string, Summary>,
) {
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await client.request("thread/list", {
      cursor,
      limit: 100,
      modelProviders: [],
      sourceKinds: sources,
      archived,
      sortKey: "updated_at",
      sortDirection: "desc",
    });
    for (const t of page.data) {
      if (!t?.id || typeof t.id !== "string")
        throw new HistoryError("线程标识无效。");
      if (!sessions.has(t.id)) sessions.set(t.id, summary(t, archived));
    }
    cursor = nextPage(page.nextCursor, seen);
  } while (cursor);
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
  const sessions = new Map<string, Summary>();
  await collect(source, false, sessions);
  await collect(source, true, sessions);
  return [...sessions.values()].sort(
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
