import type {
  SessionListItem,
  SubagentDto,
  AgentHistoryGrant,
} from "../../../types/api.ts";
import type { AgentIdentity, SessionIdentity } from "../../../types/session.ts";
import { resolveSessionParents } from "../../session-parent-relations.ts";
import { normalizedAgentPath } from "../../session-identity.ts";

export const MAX_AGENTS = 256;
export const MAX_DEPTH = 16;
export interface Agent {
  threadId: string;
  parentThreadId: string | null;
  depth: number;
  sessionId?: string;
  history?: { sessionId: string; token: string };
  guardian: boolean;
  archived: boolean;
  identity?: AgentIdentity | null;
  label: string;
  evidence: string[];
  reason?: string;
}
export interface AgentLinks {
  parentThreadId?: string | null;
  metadata?: SessionIdentity;
  children?: readonly string[];
  subagents?: readonly SubagentDto[];
  grants?: readonly AgentHistoryGrant[];
  activities?: ReadonlyMap<string, string | null>;
}
export interface AgentGraph {
  rootThreadId: string;
  agents: Map<string, Agent>;
  warnings: string[];
  rootSessionId?: string;
}
interface Edge {
  parent: string;
  child: string;
  evidence: Set<string>;
  link?: SubagentDto;
  grant?: AgentHistoryGrant;
  path?: string | null;
  blocked?: string;
}
type Edges = Map<string, Map<string, Edge>>;
const thread = (s: SessionListItem) => s.threadId ?? s.sessionId;
const parentOf = (s: SessionListItem) =>
  s.parentThreadId ?? s.agent?.parentThreadId;

function edge(edges: Edges, parent: string, child: string) {
  let list = edges.get(parent);
  if (!list) edges.set(parent, (list = new Map()));
  let value = list.get(child);
  if (!value) list.set(child, (value = { parent, child, evidence: new Set() }));
  return value;
}
export function sessionIndex(
  root: SessionListItem,
  sessions: readonly SessionListItem[],
) {
  const list = sessions.some((s) => s.id === root.id)
    ? sessions
    : [root, ...sessions];
  const parents = resolveSessionParents(list);
  const records = new Map<string, SessionListItem>();
  const duplicates = new Set<string>();
  const children = new Map<string, SessionListItem[]>();
  for (const session of list) {
    const id = thread(session);
    if (records.has(id)) duplicates.add(id);
    records.set(id, session);
    const parent = parentOf(session);
    if (parent) {
      const siblings = children.get(parent) ?? [];
      siblings.push(session);
      children.set(parent, siblings);
    }
  }
  return {
    root: list.find((s) => s.id === root.id)!,
    parents,
    records,
    duplicates,
    children,
  };
}
type Index = ReturnType<typeof sessionIndex>;

function findRoot(index: Index, warnings: Set<string>, ancestors: Set<string>) {
  const visited = new Set<string>();
  let current = index.root;
  while (!visited.has(current.id)) {
    if (index.duplicates.has(thread(current))) {
      warnings.add("线程 ID 重复，无法确认根会话。");
      return;
    }
    visited.add(current.id);
    const parent = index.parents.get(current.id)!;
    if (parent.kind === "linked") {
      ancestors.add(thread(parent.session));
      current = parent.session;
      continue;
    }
    if (parent.kind === "missing")
      warnings.add("父会话未发现：" + parent.threadId);
    else if (parent.kind === "blocked") warnings.add(parent.warning);
    else if (!current.guardian && !current.agent) return current.id;
    else warnings.add("未记录父线程，无法确认根会话。");
    return;
  }
  warnings.add("父会话关联成环，无法确认根会话。");
}

function applyLink(e: Edge, link: SubagentDto) {
  e.link = link;
  e.evidence.add(link.activityStatus ? "父会话活动" : "子代理投影");
  if (link.activityStatus === "metadata_conflict" || link.agent?.conflict)
    e.blocked = link.reason ?? "元数据冲突";
}
function externalEdges(links: ReadonlyMap<string, AgentLinks>) {
  const edges: Edges = new Map();
  for (const [parent, source] of links) {
    for (const child of source.children ?? [])
      edge(edges, parent, child).evidence.add("SQLite threads");
    for (const link of source.subagents ?? [])
      applyLink(edge(edges, parent, link.threadId), link);
    for (const grant of source.grants ?? []) {
      const e = edge(edges, parent, grant.threadId);
      e.grant = grant;
      e.evidence.add("父会话记录");
    }
    for (const [child, path] of source.activities ?? []) {
      const e = edge(edges, parent, child);
      e.evidence.add("委派活动");
      e.path = path;
    }
  }
  return edges;
}
function conflicts(edges: Edges, index: Index) {
  const first = new Map<string, Edge>();
  for (const list of edges.values())
    for (const e of list.values()) {
      // 会话列表中的边在遍历时才展开，但必须和活动证据一起检查。
      const session = index.records.get(e.child);
      const parent = session && parentOf(session);
      const other =
        parent && parent !== e.parent
          ? edge(edges, parent, e.child)
          : first.get(e.child);
      if (other) other.blocked = e.blocked = "多个父线程的关联证据冲突";
      first.set(e.child, e);
    }
}

function rootAgent(session: SessionListItem): Agent {
  return {
    threadId: thread(session),
    sessionId: session.id,
    parentThreadId: null,
    depth: 0,
    guardian: !!session.guardian,
    archived: session.archived,
    identity: session.agent,
    label: (session.guardian ? "Guardian · " : "Root · ") + thread(session),
    evidence: ["当前会话"],
  };
}
function childLabel(e: Edge, session?: SessionListItem) {
  if (session?.guardian) return "Guardian · " + e.child;
  const path = session && normalizedAgentPath(session);
  return String(path || e.path || e.link?.agent?.agentPath || e.child);
}
function missingSource(parent: Agent, e: Edge) {
  const ancestor = parent.sessionId ?? parent.history?.sessionId;
  const history =
    e.grant && ancestor
      ? { sessionId: ancestor, token: e.grant.token }
      : undefined;
  return { history, reason: e.link?.reason ?? "缺少子会话 rollout" };
}
function childAgent(parent: Agent, e: Edge, session?: SessionListItem): Agent {
  return {
    threadId: e.child,
    sessionId: session?.id,
    parentThreadId: parent.threadId,
    depth: parent.depth + 1,
    guardian: !!session?.guardian,
    archived: !!session?.archived,
    identity: session?.agent ?? e.link?.agent,
    label: childLabel(e, session),
    evidence: [...e.evidence],
    ...(session ? {} : missingSource(parent, e)),
  };
}
function blockReason(index: Index, e: Edge, session?: SessionListItem) {
  if (index.duplicates.has(e.child)) return "线程 ID 重复";
  if (e.blocked) return e.blocked;
  if (!session) return;
  if (e.link?.available && e.link.id !== session.id)
    return "会话身份已变化，请刷新";
  return identityConflict(e, session);
}
function identityConflict(e: Edge, session: SessionListItem) {
  const parents = [session.parentThreadId, session.agent?.parentThreadId];
  if (session.agent?.conflict || parents.some((id) => id && id !== e.parent))
    return "父子元数据冲突";
  if (session.agent?.threadId && session.agent.threadId !== e.child)
    return "子线程标识冲突";
}

function withMetadata(agent: Agent, metadata?: SessionIdentity) {
  if (!metadata) return agent;
  const guardian = agent.guardian || !!metadata.guardian;
  const identity = agent.identity ?? metadata.agent;
  let label = agent.label;
  if (!agent.sessionId && identity?.agentPath) label = identity.agentPath;
  if (guardian) label = "Guardian · " + agent.threadId;
  return {
    ...agent,
    label,
    identity,
    guardian,
    archived: agent.archived || !!metadata.archived,
  };
}
function addAgent(state: GraphState, parent: Agent, e: Edge) {
  const { agents, warnings, index } = state;
  if (agents.has(e.child) || state.ancestors.has(e.child)) {
    warnings.add(e.child + " 发生循环或父线程冲突，已停止关联。");
    return;
  }
  if (agents.size >= MAX_AGENTS || parent.depth >= MAX_DEPTH) {
    warnings.add("达到代理数量或深度上限，部分分支未读取。");
    return;
  }
  const session =
    index.records.get(e.child) ?? (e.link?.available ? e.link : undefined);
  const reason = blockReason(index, e, session);
  if (reason) {
    warnings.add(e.child + " · " + reason);
    return;
  }
  agents.set(e.child, childAgent(parent, e, session));
}
interface GraphState {
  canExpand: (agent: Agent) => boolean;
  index: Index;
  ancestors: Set<string>;
  agents: Map<string, Agent>;
  warnings: Set<string>;
}
function visit(state: GraphState, edges: Edges) {
  const { index, agents } = state;
  for (const parent of agents.values()) {
    if (index.duplicates.has(parent.threadId) || !state.canExpand(parent))
      continue;
    for (const child of index.children.get(parent.threadId) ?? []) {
      edge(edges, parent.threadId, thread(child)).evidence.add(
        "parent_thread_id",
      );
    }
    for (const e of edges.get(parent.threadId)?.values() ?? [])
      addAgent(state, parent, e);
  }
}
export function buildAgentGraph(
  index: Index,
  links: ReadonlyMap<string, AgentLinks> = new Map(),
  canExpand: (agent: Agent) => boolean = () => true,
): AgentGraph {
  const rootThreadId = thread(index.root);
  const agents = new Map([[rootThreadId, rootAgent(index.root)]]);
  const warnings = new Set<string>();
  const ancestors = new Set<string>();
  const rootSessionId = findRoot(index, warnings, ancestors);
  const edges = externalEdges(links);
  conflicts(edges, index);
  visit({ index, agents, warnings, ancestors, canExpand }, edges);
  for (const [id, agent] of agents)
    agents.set(id, withMetadata(agent, links.get(id)?.metadata));
  return { rootThreadId, agents, warnings: [...warnings], rootSessionId };
}
