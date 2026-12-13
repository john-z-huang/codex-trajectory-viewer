import type { SessionListItem } from "../types/api.ts";

export type SessionParent =
  | { kind: "root" }
  | { kind: "linked"; session: SessionListItem }
  | { kind: "missing"; threadId: string }
  | { kind: "blocked"; warning: string };

export type SessionParents = ReadonlyMap<string, SessionParent>;
type ProjectCache = Map<string, string | undefined>;

function indexThreads(sessions: readonly SessionListItem[]) {
  const threads = new Map<string, SessionListItem[]>();
  for (const session of sessions) {
    const id = session.threadId ?? session.sessionId;
    if (!id) continue;
    const candidates = threads.get(id) ?? [];
    candidates.push(session);
    threads.set(id, candidates);
  }
  return threads;
}

function resolveParent(
  session: SessionListItem,
  threads: ReadonlyMap<string, SessionListItem[]>,
): SessionParent {
  const threadId = session.parentThreadId ?? session.agent?.parentThreadId;
  if (!threadId) return { kind: "root" };
  if (session.agent?.conflict)
    return { kind: "blocked", warning: "父会话关联冲突" };
  const candidates = threads.get(threadId) ?? [];
  if (candidates.length === 0) return { kind: "missing", threadId };
  if (candidates.length > 1)
    return { kind: "blocked", warning: "父会话 ID 重复，无法确定关联" };
  return { kind: "linked", session: candidates[0] };
}

export function resolveSessionParents(
  sessions: readonly SessionListItem[],
): SessionParents {
  const threads = indexThreads(sessions);
  return new Map(
    sessions.map((session) => [session.id, resolveParent(session, threads)]),
  );
}

function terminalProject(
  session: SessionListItem,
  parent?: SessionParent,
): string {
  // 未发现父记录时没有根目录依据，同父子会话统一进入“项目未知”。
  if (parent?.kind === "missing") return "";
  return session.cwd ?? "";
}

function resolveRootProject(
  session: SessionListItem,
  parents: SessionParents,
  cache: ProjectCache,
) {
  const visited = new Set<string>();
  let current = session;
  let projectCwd: string | undefined;
  while (!visited.has(current.id)) {
    if (cache.has(current.id)) {
      projectCwd = cache.get(current.id);
      break;
    }
    visited.add(current.id);
    const parent = parents.get(current.id);
    if (parent?.kind !== "linked") {
      projectCwd = terminalProject(current, parent);
      break;
    }
    current = parent.session;
  }
  // 成环时缓存 undefined，保留各记录自己的 cwd，不猜测根项目。
  for (const id of visited) cache.set(id, projectCwd);
  return projectCwd;
}

export function projectSessionsByRoot(
  sessions: readonly SessionListItem[],
  parents: SessionParents,
) {
  const cache: ProjectCache = new Map();
  return sessions.map((session) => {
    const projectCwd =
      resolveRootProject(session, parents, cache) ?? session.cwd ?? "";
    return { ...session, projectCwd };
  });
}
