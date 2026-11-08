import { readThreadSummaries } from "../sqlite-reader.js";
import { linkSubagents } from "../subagents.js";
import { discoverSessions, mergeThreadSummary } from "../session-discovery.js";
import type {
  JsonRecord,
  Session,
  SessionSummary,
  SubagentActivity,
  SubagentLink,
} from "../types.js";
import type { SessionApiContext, SessionDetailContext } from "./context.js";
import { sendJson } from "./http.js";

export async function sendSessionList(context: SessionApiContext) {
  const { home, sqliteHome, logger, requestContext, sqliteOptions } = context;
  const sessions = await discoverSessions(home, logger, requestContext);
  const threads = await readThreadSummaries(
    sqliteHome,
    sessions,
    logger,
    requestContext,
    sqliteOptions,
  );
  const summaries = sessions.map((session) =>
    mergeThreadSummary(session, threads.get(String(session.sessionId))),
  );
  attachParentSummaries(summaries);
  sendJson(context.response, 200, summaries);
}

function attachParentSummaries(summaries: SessionSummary[]) {
  const sessionsByThreadId = new Map(
    summaries.map((session) => [String(session.sessionId), session]),
  );
  for (const session of summaries) {
    const parentThreadId =
      session.agent?.parentThreadId ?? session.parentThreadId;
    if (!parentThreadId) continue;
    const parent = session.agent?.conflict
      ? null
      : sessionsByThreadId.get(String(parentThreadId));
    attachParentSummary(session, parent);
  }
}

function attachParentSummary(
  session: SessionSummary,
  parent: SessionSummary | null | undefined,
) {
  session.projectCwd = session.cwd || parent?.cwd || "";
  if (!session.agent) return;
  session.agent = {
    ...session.agent,
    parentSessionId: parent?.id ?? null,
    parentTitle: parent ? parent.title || parent.preview || null : null,
  };
}

/**
 * 根据已发现会话与活动证据生成子代理摘要。
 */
export async function buildSubagentProjection(
  context: SessionDetailContext,
  activities: SubagentActivity[],
) {
  const {
    session: parent,
    sessions,
    sqliteHome,
    logger,
    requestContext,
    sqliteOptions,
  } = context;
  const linkedSubagents = linkSubagents(parent, sessions, activities);
  const childSessions = linkedSubagents
    .map((link) => link.session)
    .filter((session): session is Session => session !== null);
  const childThreads = await readThreadSummaries(
    sqliteHome,
    childSessions,
    logger,
    requestContext,
    sqliteOptions,
  );
  return linkedSubagents.map((link) => projectSubagent(link, childThreads));
}

function projectSubagent(
  link: SubagentLink,
  childThreads: Map<string, JsonRecord>,
) {
  if (!link.session) {
    return {
      threadId: link.threadId,
      agent: link.agent,
      activityStatus: link.status,
      available: false,
      reason: link.reason,
    };
  }
  return {
    ...mergeThreadSummary(
      link.session,
      childThreads.get(String(link.session.sessionId)),
    ),
    threadId: link.threadId,
    agent: link.agent ?? link.session._agent,
    activityStatus: link.status,
    available: true,
    reason: null,
  };
}
