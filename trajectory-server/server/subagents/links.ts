import type {
  AgentMetadata,
  Session,
  SubagentActivity,
  SubagentLink,
} from "../types.js";

function latestCandidates(parent: Session, sessions: Session[]) {
  const candidates = new Map<string, Session>();
  for (const session of sessions) {
    if (
      typeof session.sessionId !== "string" ||
      !session.sessionId ||
      session.sessionId === parent.sessionId
    )
      continue;
    const existing = candidates.get(session.sessionId);
    if (!existing || session.timestamp > existing.timestamp)
      candidates.set(session.sessionId, session);
  }
  return candidates;
}

function metadataLink(session: Session, agent: AgentMetadata): SubagentLink {
  if (
    agent.conflict ||
    !agent.threadId ||
    agent.threadId !== session.sessionId
  ) {
    return {
      threadId: session.sessionId,
      session: null,
      agent: { ...agent, threadId: session.sessionId },
      status: "metadata_conflict",
      reason: "子代理元数据中的父子标识不一致，已停止自动关联。",
    };
  }
  return {
    threadId: session.sessionId,
    session,
    agent,
    status: null,
    reason: null,
  };
}

function activityLink(
  parent: Session,
  activity: SubagentActivity,
  candidate: Session | undefined,
): SubagentLink {
  const agent = candidate?._agent;
  if (agent?.parentThreadId && agent.parentThreadId !== parent.sessionId) {
    return {
      threadId: activity.threadId,
      session: null,
      agent: {
        ...agent,
        threadId: activity.threadId,
        agentPath: agent.agentPath ?? activity.agentPath,
      },
      status: "metadata_conflict",
      reason: "父会话事件与子会话元数据指向不同父线程，已停止自动关联。",
    };
  }
  return {
    threadId: activity.threadId,
    session: candidate ?? null,
    agent: agent ?? {
      threadId: activity.threadId,
      parentThreadId: parent.sessionId,
      sourceParentThreadId: null,
      conflict: false,
      agentPath: activity.agentPath,
      nickname: null,
      role: null,
      depth: null,
    },
    status: activity.status,
    reason: candidate
      ? null
      : "父会话记录了该子代理，但没有发现可读取的子会话 rollout。",
  };
}

function sortKey(link: SubagentLink): string {
  return String(
    link.agent?.agentPath ?? link.session?.timestamp ?? link.threadId,
  );
}

// 给已知父线程的回报是通信，不能据此把父线程反向列为子代理。
function isParentReply(session: Session, activity: SubagentActivity) {
  const parent = session.parentThreadId ?? session._agent?.parentThreadId;
  return activity.status === "interacted" && activity.threadId === parent;
}

export function linkSubagents(
  parent: Session,
  sessions: Session[],
  activities: SubagentActivity[],
): SubagentLink[] {
  const related = new Map<string, SubagentLink>();
  const candidates = latestCandidates(parent, sessions);
  for (const session of candidates.values()) {
    const agent = session._agent;
    if (agent?.parentThreadId === parent.sessionId)
      related.set(session.sessionId, metadataLink(session, agent));
  }
  for (const activity of activities) {
    if (isParentReply(parent, activity)) continue;
    const existing = related.get(activity.threadId);
    if (existing?.status === "metadata_conflict") {
      existing.status = activity.status ?? existing.status;
      continue;
    }
    related.set(
      activity.threadId,
      activityLink(parent, activity, candidates.get(activity.threadId)),
    );
  }
  return [...related.values()].sort((a, b) =>
    sortKey(a).localeCompare(sortKey(b)),
  );
}
