import { sessionKindLabel } from "./session-identity.ts";
import type { ProjectDto } from "../types/api.ts";
import type { ProjectGroup, SessionIdentity } from "../types/session.ts";

export function timestampValue(session: SessionIdentity): number {
  const value = new Date(
    (session.updatedAt ?? session.timestamp ?? 0) as string | number,
  ).valueOf();
  return Number.isFinite(value) ? value : 0;
}

export function projectName(cwd: string): string {
  if (!cwd) return "项目未知";
  const trimmed = cwd.replace(/[\\/]+$/, "");
  return trimmed.split(/[\\/]/).at(-1) || cwd;
}

export function filterProjects(
  projects: readonly ProjectDto[],
  search: string,
) {
  const query = search.trim().normalize("NFC").toLocaleLowerCase();
  if (!query) return projects;
  return projects.filter(
    ({ name, cwd }) =>
      name.normalize("NFC").toLocaleLowerCase().includes(query) ||
      cwd.normalize("NFC").toLocaleLowerCase().includes(query),
  );
}

export function archiveLabel(session: SessionIdentity) {
  if (session.archived === null) return "归档状态未知";
  return session.archived ? "已归档" : "活动";
}

export function matchesSession(
  session: SessionIdentity,
  query: string,
): boolean {
  const agent = session.agent;
  const searchable = [
    session.title,
    session.preview,
    session.cwd,
    session.projectCwd,
    session.model,
    session.source,
    session.sessionId,
    session.parentThreadId,
    session.filename,
    archiveLabel(session),
    sessionKindLabel(session),
    agent ? "子代理 子代理会话" : "",
    agent?.agentPath,
    agent?.nickname,
    agent?.role,
    agent?.parentTitle,
    agent?.parentThreadId,
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
  return searchable.includes(query);
}

export function groupSessionsByProject<T extends SessionIdentity>(
  sessions: readonly T[],
  search = "",
): ProjectGroup<T>[] {
  const groups = new Map<string, ProjectGroup<T>>();
  for (const session of sessions) {
    const recordedCwd = session.projectCwd ?? session.cwd;
    const cwd = typeof recordedCwd === "string" ? recordedCwd.trim() : "";
    const key = cwd || "\u0000unknown-project";
    if (!groups.has(key))
      groups.set(key, {
        key,
        cwd,
        name: projectName(cwd),
        sessions: [],
        latest: 0,
      });
    const group = groups.get(key)!;
    group.sessions.push(session);
    group.latest = Math.max(group.latest, timestampValue(session));
  }

  const query = search.trim().toLocaleLowerCase();
  return [...groups.values()]
    .map((group) => {
      const projectMatches =
        !query ||
        `${group.name} ${group.cwd || "项目未知"}`
          .toLocaleLowerCase()
          .includes(query);
      const sessionsInGroup = projectMatches
        ? group.sessions
        : group.sessions.filter((session) => matchesSession(session, query));
      return {
        ...group,
        sessions: sessionsInGroup.sort(
          (a, b) => timestampValue(b) - timestampValue(a),
        ),
      };
    })
    .filter((group) => group.sessions.length > 0)
    .sort(
      (a, b) => b.latest - a.latest || a.name.localeCompare(b.name, "zh-CN"),
    );
}
