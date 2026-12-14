import { isRecord, property } from "./json-fields.ts";
import type {
  AgentIdentity,
  NormalizedSession,
  SessionIdentity,
} from "../types/session.ts";

const subagentKeys = ["sub_agent", "subagent", "subAgent"];

function recordedText(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function agentPathText(value: unknown): string | null {
  if (Array.isArray(value))
    return value.filter((part) => typeof part === "string").join("/") || null;
  return typeof value === "string" && value.trim() ? value : null;
}

function serializedSource(session: SessionIdentity): object | null {
  const source = session.source;
  if (source && typeof source === "object") return source;
  if (typeof source !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(source);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function threadSpawn(source: unknown) {
  for (const key of subagentKeys) {
    const spawn = property(property(source, key), "thread_spawn");
    if (isRecord(spawn)) return spawn;
  }
}

function isGuardian(session: SessionIdentity, source: object | null): boolean {
  return (
    Boolean(session.guardian) ||
    session.thread_source === "guardian_review" ||
    subagentKeys.some(
      (key) => property(property(source, key), "other") === "guardian",
    )
  );
}

function hasTypedSubagentSource(source: object | null): boolean {
  return Boolean(
    source && subagentKeys.some((key) => Object.hasOwn(source, key)),
  );
}

export function normalizedAgentPath(session: SessionIdentity): string | null {
  const spawn = threadSpawn(serializedSource(session));
  const agentPath =
    agentPathText(session.agent?.agentPath) ??
    agentPathText(session.agent_path) ??
    agentPathText(property(spawn, "agent_path"));
  return agentPath?.replace(/^\/root\//, "") || null;
}

function guardianParentThreadId(session: SessionIdentity): string | undefined {
  return (
    session.parentThreadId ||
    recordedText(session.parent_thread_id) ||
    session.agent?.parentThreadId ||
    undefined
  );
}

function normalizeGuardian<T extends SessionIdentity>(
  session: T,
): NormalizedSession<T> {
  return {
    ...session,
    agent: undefined,
    guardian: true,
    parentThreadId: guardianParentThreadId(session),
    projectCwd: session.cwd || "",
  };
}

function isLegacyAgent(
  session: SessionIdentity,
  parentThreadId: string | null,
): boolean {
  const hasIdentity = Boolean(
    agentPathText(session.agent_path) ||
    recordedText(session.agent_nickname) ||
    recordedText(session.agent_role),
  );
  return Boolean(
    typeof session.source === "string" &&
    session.source.trim().length > 0 &&
    parentThreadId &&
    hasIdentity,
  );
}

function agentRuntimeIdentity(session: SessionIdentity, spawn: unknown) {
  const depth = property(spawn, "depth");
  return {
    agentPath:
      agentPathText(session.agent_path) ??
      agentPathText(property(spawn, "agent_path")),
    nickname:
      session.agent_nickname ?? property(spawn, "agent_nickname") ?? null,
    role: session.agent_role ?? property(spawn, "agent_role") ?? null,
    depth:
      typeof depth === "number" && Number.isSafeInteger(depth) ? depth : null,
  };
}

interface ParentIdentity {
  sourceParentThreadId: string | null;
  directParentThreadId: string | null;
}

function agentIdentity(
  session: SessionIdentity,
  spawn: unknown,
  parents: ParentIdentity,
): AgentIdentity {
  const { sourceParentThreadId, directParentThreadId } = parents;
  return {
    threadId: session.sessionId ?? null,
    parentThreadId: sourceParentThreadId ?? directParentThreadId,
    sourceParentThreadId,
    conflict: Boolean(
      sourceParentThreadId &&
      directParentThreadId &&
      sourceParentThreadId !== directParentThreadId,
    ),
    ...agentRuntimeIdentity(session, spawn),
  };
}

function normalizeSessionIdentity<T extends SessionIdentity>(
  session: T,
): NormalizedSession<T> {
  const source = serializedSource(session);
  const spawn = threadSpawn(source);
  if (isGuardian(session, source)) return normalizeGuardian(session);
  if (hasTypedSubagentSource(source) && !spawn) {
    return {
      ...session,
      agent: undefined,
      guardian: session.guardian,
      parentThreadId: session.parentThreadId,
      projectCwd: session.cwd || "",
    };
  }
  if (session.agent) return session;
  const sourceParentThreadId = recordedText(
    property(spawn, "parent_thread_id"),
  );
  const directParentThreadId = recordedText(session.parent_thread_id);
  if (!sourceParentThreadId && !isLegacyAgent(session, directParentThreadId))
    return session;
  return {
    ...session,
    agent: agentIdentity(session, spawn, {
      sourceParentThreadId,
      directParentThreadId,
    }),
  };
}

function recordedProjectCwd(
  session: SessionIdentity,
  parent?: SessionIdentity,
): string {
  return session.cwd || parent?.cwd || "";
}

function parentReference(agent: AgentIdentity, parent?: SessionIdentity) {
  return {
    parentSessionId: agent.parentSessionId ?? parent?.id ?? null,
    parentTitle: agent.parentTitle || parent?.title || parent?.preview || null,
  };
}

function withParentContext<T extends SessionIdentity>(
  session: NormalizedSession<T>,
  byThreadId: ReadonlyMap<string, NormalizedSession<T>>,
): NormalizedSession<T> {
  if (session.guardian && session.parentThreadId) {
    const parent = byThreadId.get(session.parentThreadId);
    return { ...session, projectCwd: recordedProjectCwd(session, parent) };
  }
  const agent = session.agent;
  if (!agent?.parentThreadId) return session;
  const parent = agent.conflict
    ? undefined
    : byThreadId.get(String(agent.parentThreadId));
  return {
    ...session,
    projectCwd: session.projectCwd || recordedProjectCwd(session, parent),
    agent: { ...agent, ...parentReference(agent, parent) },
  };
}

export function normalizeSessionAgents<T extends SessionIdentity>(
  sessions: readonly T[],
): NormalizedSession<T>[];
export function normalizeSessionAgents<
  T extends SessionIdentity = SessionIdentity,
>(sessions: unknown): NormalizedSession<T>[];
export function normalizeSessionAgents<T extends SessionIdentity>(
  sessions: unknown,
): NormalizedSession<T>[] {
  // 列表接口负责数组契约；保持旧版非数组响应的 map 失败行为。
  const list = sessions as readonly T[];
  const normalized = list.map(normalizeSessionIdentity);
  const byThreadId = new Map(
    normalized.map((session) => [String(session.sessionId), session]),
  );
  return normalized.map((session) => withParentContext(session, byThreadId));
}

export function sessionDisplayTitle(
  session: SessionIdentity,
  fallback = session.title || session.preview,
): string {
  const agentPath = session.agent ? normalizedAgentPath(session) : null;
  if (agentPath) return agentPath;
  return session.title || session.preview || fallback || "未命名会话";
}

export function sessionKindLabel(session: SessionIdentity): string {
  if (session.guardian) return "Guardian会话";
  return session.agent ? "子代理会话" : "主会话";
}
