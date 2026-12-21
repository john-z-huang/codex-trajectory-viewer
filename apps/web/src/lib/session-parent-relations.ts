import type { HistoryPage, SessionListItem } from "../types/api.ts";
import { sessionKindLabel } from "./session-identity.ts";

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

function detailParent(
  current: SessionListItem,
  { thread, summary }: HistoryPage,
  threads: ReadonlyMap<string, SessionListItem[]>,
): SessionParent {
  const listedParent = current.parentThreadId ?? current.agent?.parentThreadId;
  if (
    summary.agent?.conflict ||
    (listedParent &&
      thread.parentThreadId &&
      listedParent !== thread.parentThreadId)
  )
    return { kind: "blocked", warning: "父会话关联冲突" };
  return resolveParent(
    {
      ...current,
      parentThreadId: thread.parentThreadId ?? listedParent,
    },
    threads,
  );
}

function childLinks(
  sessions: readonly SessionListItem[],
  threads: ReadonlyMap<string, SessionListItem[]>,
  id: string,
) {
  const targets = new Map<SessionListItem, string>();
  for (const session of sessions) {
    const owner = resolveParent(session, threads);
    if (owner.kind === "linked" && owner.session.id === id)
      targets.set(session, sessionKindLabel(session));
  }
  return targets;
}

function forkOrigin(
  threads: ReadonlyMap<string, SessionListItem[]>,
  id: string | null | undefined,
) {
  const matches = id ? threads.get(id) : undefined;
  return matches?.length === 1 ? matches[0] : undefined;
}

export function sessionLinks(
  sessions: readonly SessionListItem[],
  detail: HistoryPage,
) {
  const { thread, summary } = detail;
  const threads = indexThreads(sessions);
  const current = sessions.find((s) => s.id === summary.id) ?? summary;
  const parent = detailParent(current, detail, threads);
  const links: { session: SessionListItem; label: string }[] = [];
  if (parent.kind === "blocked") return { links, warning: parent.warning };
  const targets = childLinks(sessions, threads, summary.id);
  if (parent.kind === "linked") targets.set(parent.session, "父会话");
  const origin = forkOrigin(threads, thread.forkedFromId);
  if (origin) targets.set(origin, "分支来源");
  for (const [session, label] of targets) {
    if (session.id !== summary.id && !session.agent?.conflict)
      links.push({ session, label });
  }
  return { links };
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
