import { property } from "./json-fields.ts";
import type { NormalizedSession, SessionIdentity } from "../types/session.ts";

function agentPathText(value: unknown): string | null {
  if (Array.isArray(value)) {
    return value.filter((part) => typeof part === "string").join("/") || null;
  }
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

export function normalizedAgentPath(session: SessionIdentity): string | null {
  const source = serializedSource(session);
  const spawn =
    property(property(source, "sub_agent"), "thread_spawn") ??
    property(property(source, "subagent"), "thread_spawn");
  const agentPath =
    agentPathText(session.agent?.agentPath) ??
    agentPathText(session.agent_path) ??
    agentPathText(property(spawn, "agent_path"));
  return agentPath?.replace(/^\/root\//, "") || null;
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
  // The list endpoint supplies this contract. Keep the existing map failure for
  // a non-list response; normalization does not introduce a stricter validator.
  const list = sessions as readonly T[];
  const withAgent = list.map((session): NormalizedSession<T> => {
    const source = serializedSource(session);
    const spawn =
      property(property(source, "sub_agent"), "thread_spawn") ??
      property(property(source, "subagent"), "thread_spawn");
    const hasTypedSubagentSource =
      source &&
      (Object.hasOwn(source, "sub_agent") || Object.hasOwn(source, "subagent"));
    const isGuardian =
      Boolean(session.guardian) ||
      session.thread_source === "guardian_review" ||
      property(property(source, "subagent"), "other") === "guardian" ||
      property(property(source, "sub_agent"), "other") === "guardian";
    if (isGuardian || (hasTypedSubagentSource && !spawn)) {
      return {
        ...session,
        agent: undefined,
        guardian: isGuardian || session.guardian,
        parentThreadId: isGuardian
          ? session.parentThreadId ||
            (typeof session.parent_thread_id === "string"
              ? session.parent_thread_id
              : undefined) ||
            session.agent?.parentThreadId ||
            undefined
          : session.parentThreadId,
        projectCwd: session.cwd || "",
      };
    }
    if (session.agent) return session;

    const recordedParentThreadId = property(spawn, "parent_thread_id");
    const sourceParentThreadId =
      typeof recordedParentThreadId === "string" && recordedParentThreadId
        ? recordedParentThreadId
        : null;
    const directParentThreadId =
      typeof session.parent_thread_id === "string" && session.parent_thread_id
        ? session.parent_thread_id
        : null;
    const hasLegacyAgentIdentity = Boolean(
      agentPathText(session.agent_path) ||
      (typeof session.agent_nickname === "string" && session.agent_nickname) ||
      (typeof session.agent_role === "string" && session.agent_role),
    );
    const isLegacyAgent =
      typeof session.source === "string" &&
      session.source.trim().length > 0 &&
      directParentThreadId &&
      hasLegacyAgentIdentity;
    if (!sourceParentThreadId && !isLegacyAgent) return session;

    const depth = property(spawn, "depth");
    return {
      ...session,
      agent: {
        threadId: session.sessionId ?? null,
        parentThreadId: sourceParentThreadId ?? directParentThreadId,
        sourceParentThreadId,
        conflict: Boolean(
          sourceParentThreadId &&
          directParentThreadId &&
          sourceParentThreadId !== directParentThreadId,
        ),
        agentPath:
          agentPathText(session.agent_path) ??
          agentPathText(property(spawn, "agent_path")),
        nickname:
          session.agent_nickname ?? property(spawn, "agent_nickname") ?? null,
        role: session.agent_role ?? property(spawn, "agent_role") ?? null,
        depth: Number.isSafeInteger(depth) ? (depth as number) : null,
      },
    };
  });

  const byThreadId = new Map(
    withAgent.map((session) => [String(session.sessionId), session]),
  );
  return withAgent.map((session) => {
    const agent = session.agent;
    if (session.guardian && session.parentThreadId) {
      const parent = byThreadId.get(session.parentThreadId);
      return { ...session, projectCwd: session.cwd || parent?.cwd || "" };
    }
    if (!agent?.parentThreadId) return session;
    const parent = agent.conflict
      ? null
      : byThreadId.get(String(agent.parentThreadId));
    return {
      ...session,
      projectCwd: session.projectCwd || session.cwd || parent?.cwd || "",
      agent: {
        ...agent,
        parentSessionId: agent.parentSessionId ?? parent?.id ?? null,
        parentTitle:
          agent.parentTitle || parent?.title || parent?.preview || null,
      },
    };
  });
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
