import { normalizeSessionAgents } from "../../lib/session-identity.ts";
import { projectRolloutLines } from "../../lib/rollout.ts";
import {
  buildTrajectory,
  type Trajectory,
} from "../../lib/trajectory/index.ts";
import type {
  Agent,
  AgentLinks,
} from "../../lib/trajectory/aggregate/agent-graph.ts";
import type { SessionMetadataDto, SessionListItem } from "../../types/api.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";
import type { TimelineProps } from "../timeline/index.ts";
import {
  initialEvidenceData,
  awaitTask,
  loadEvidenceBatch,
  type EvidenceData,
} from "../session-evidence/index.ts";
import {
  enqueueSessionView,
  SessionViewError,
  STALE_SESSION_RESPONSE,
} from "../../lib/session-view-requests.ts";

export interface AggregateInput {
  detail: SessionMetadataDto;
  sessions?: readonly SessionListItem[];
  rollout?: TimelineProps["rollout"];
  timeline: readonly TimelineDisplayFields[];
  tabId?: string;
}
export interface Resource {
  data: EvidenceData;
  model: Trajectory;
  links: AgentLinks;
  warnings: string[];
}
export interface Batch {
  signal: AbortSignal;
  tabId?: string;
  isCurrent(): boolean;
}
function withoutTurnMessages(data: EvidenceData) {
  data.sources = data.sources.map((source) => ({
    ...source,
    tables: source.tables.map((table) => ({
      ...table,
      turnMessages: undefined,
    })),
  }));
  return data;
}
function sourceData(input: AggregateInput) {
  const { detail, rollout, timeline } = input;
  const data = initialEvidenceData(detail, rollout);
  if (
    timeline[0]?.lineNumber === 1 &&
    timeline.every(
      (e, i) =>
        e.lineNumber === i + 1 &&
        e.originalLocator?.revision === rollout?.revision,
    )
  ) {
    data.entries = [...timeline];
    data.loadedLines = timeline.length;
    data.rolloutComplete = data.loadedLines === data.totalLines;
  }
  return data;
}
function childActivities(
  model: Trajectory,
  threadId: string,
  parentThreadId?: string | null,
) {
  const activities = new Map<string, string | null>();
  for (const group of model.groups)
    for (const event of group.events) {
      const child = event.facts.delegation;
      if (event.facts.identityConflict || event.threadId !== threadId) continue;
      if (
        child?.kind === "interacted" &&
        child.agentThreadId === parentThreadId
      )
        continue;
      if (child?.agentThreadId)
        activities.set(child.agentThreadId, child.agentPath);
    }
  return activities;
}
function linksFor(
  model: Trajectory,
  data: EvidenceData,
  previous: AgentLinks,
): AgentLinks {
  const { parentThreadId, subagents } = previous;
  const activities = childActivities(model, data.threadId, parentThreadId);
  const state = data.sources.find((s) => s.database === "state_5.sqlite");
  return {
    parentThreadId,
    activities,
    subagents,
    grants: data.agentHistory.filter(
      (g) => g.threadId !== parentThreadId || activities.has(g.threadId),
    ),
    children: state?.childThreadIds,
    metadata: stateMetadata(data),
  };
}
function threadRows(data: EvidenceData) {
  return data.sources
    .find((s) => s.database === "state_5.sqlite")
    ?.tables.find((t) => t.table === "threads")?.rows;
}
function stateMetadata(data: EvidenceData) {
  const rows = threadRows(data);
  if (!rows || rows.length !== 1) return;
  const row = rows[0];
  const [session] = normalizeSessionAgents([
    {
      sessionId: data.threadId,
      source: row.source,
      thread_source: row.thread_source,
      parent_thread_id: row.parent_thread_id,
      agent_path: row.agent_path,
      agent_nickname: row.agent_nickname,
      agent_role: row.agent_role,
      archived: /^(1|true|yes)$/i.test(String(row.archived)),
    },
  ]);
  return session;
}
function resource(
  data: EvidenceData,
  source: Pick<Resource, "links" | "warnings">,
): Resource {
  const model = buildTrajectory({
    ...data,
    sources: data.sources.filter(
      (s) => s.database === "thread_history_1.sqlite",
    ),
  });
  return {
    data,
    model,
    links: linksFor(model, data, source.links),
    warnings: source.warnings,
  };
}
export function windowResource(input: AggregateInput): Resource {
  return resource(withoutTurnMessages(sourceData(input)), {
    links: {
      subagents: input.detail.subagents,
      parentThreadId:
        input.detail.parentThreadId ?? input.detail.agent?.parentThreadId,
    },
    warnings: input.rollout?.warnings ?? [],
  });
}

class AgentIdentityError extends Error {}
export function identityConflict(error: unknown) {
  return (
    error instanceof AgentIdentityError ||
    (error instanceof SessionViewError && error.code === "agent_conflict")
  );
}
async function openHistory(agent: Agent, batch: Batch) {
  const route = agent.history!;
  const task = enqueueSessionView(
    route.sessionId,
    { view: "history", agentToken: route.token },
    { ...batch, priority: 1 },
  );
  const value = await awaitTask(task, batch.signal);
  if (value === STALE_SESSION_RESPONSE) return;
  if (value.threadId !== agent.threadId || !value.supplementRevision)
    throw new AgentIdentityError("SQLite 子线程身份或版本不匹配");
  const data = initialEvidenceData({
    ...value,
    id: route.sessionId,
    sessionId: agent.threadId,
  });
  return resource(withoutTurnMessages(data), {
    links: { parentThreadId: agent.parentThreadId },
    warnings: [],
  });
}
function verifyState(agent: Agent, data: EvidenceData) {
  const rows = threadRows(data);
  const metadata = stateMetadata(data);
  const parents = [metadata?.parent_thread_id, metadata?.agent?.parentThreadId];
  if (
    (rows?.length ?? 0) > 1 ||
    parents.some((parent) => parent && parent !== agent.parentThreadId)
  )
    throw new AgentIdentityError(
      "SQLite 线程身份或父线程冲突，已停止自动关联。",
    );
}
function verifyWindow(agent: Agent, value: SessionMetadataDto) {
  const parent = value.parentThreadId ?? value.agent?.parentThreadId;
  if (
    value.id !== agent.sessionId ||
    (value.threadId ?? value.sessionId) !== agent.threadId ||
    value.agent?.conflict ||
    (parent && parent !== agent.parentThreadId)
  )
    throw new AgentIdentityError(
      "会话或父线程标识冲突，已停止自动关联。请刷新会话。",
    );
}
export async function readAgent(agent: Agent, batch: Batch) {
  if (!agent.sessionId) return openHistory(agent, batch);
  const task = enqueueSessionView(
    agent.sessionId,
    { view: "window", line: 1 },
    { ...batch, priority: 1 },
  );
  const value = await awaitTask(task, batch.signal);
  if (value === STALE_SESSION_RESPONSE) return;
  verifyWindow(agent, value);
  const timeline = projectRolloutLines(value.lines, {
    revision: value.rollout.revision,
    sessionId: agent.sessionId,
  });
  const loaded = windowResource({
    detail: value,
    rollout: value.rollout,
    timeline,
  });
  verifyState(agent, loaded.data);
  return loaded;
}

export async function readMore(
  input: { agent: Agent; source: Resource },
  batch: Batch,
) {
  const { agent, source } = input;
  let data = source.data;
  const id = agent.sessionId ?? agent.history!.sessionId;
  await loadEvidenceBatch({
    ...batch,
    projectOnly: true,
    agentToken: agent.history?.token,
    detail: {
      id,
      sessionId: agent.threadId,
      supplementRevision: data.supplementRevision,
      supplement: data.sources,
    },
    rollout: { revision: data.revision, totalLines: data.totalLines },
    current: () => data,
    update: (transform) => {
      data = transform(data);
    },
  });
  if (batch.isCurrent()) return resource(data, source);
}
