import { groupSessionsByProject, timestampValue } from "./projects.ts";
import {
  projectSessionsByRoot,
  resolveSessionParents,
} from "./session-parent-relations.ts";
import type {
  SessionParent,
  SessionParents,
} from "./session-parent-relations.ts";
import type { SessionListItem } from "../types/api.ts";
import type { ProjectGroup } from "../types/session.ts";

export { projectSidebarRows } from "./session-group-rows.ts";
export type {
  AggregateRow,
  SessionRow,
  SidebarRow,
} from "./session-group-rows.ts";

export interface SessionNode {
  key: string;
  session?: SessionListItem;
  parent?: SessionNode;
  children: SessionNode[];
  title: string;
  warning?: string;
  latest: number;
  count: number;
}

export interface SessionProject extends ProjectGroup<SessionListItem> {
  roots: SessionNode[];
  rootSessionCount: number;
}

interface ParentNodes {
  local: ReadonlyMap<string, SessionNode>;
  missing: Map<string, SessionNode>;
  projectKey: string;
}

function missingParentNode(
  threadId: string,
  projectKey: string,
  placeholders: Map<string, SessionNode>,
) {
  const existing = placeholders.get(threadId);
  if (existing) return existing;
  const node: SessionNode = {
    key: `missing:${projectKey}:${threadId}`,
    title: `父会话未发现：${threadId}`,
    children: [],
    latest: 0,
    count: 0,
  };
  placeholders.set(threadId, node);
  return node;
}

function attachParent(
  node: SessionNode,
  parent: SessionParent | undefined,
  nodes: ParentNodes,
) {
  if (!parent || parent.kind === "root") return;
  if (parent.kind === "blocked") {
    node.warning = parent.warning;
    return;
  }
  if (parent.kind === "missing") {
    node.parent = missingParentNode(
      parent.threadId,
      nodes.projectKey,
      nodes.missing,
    );
    return;
  }
  node.parent = nodes.local.get(parent.session.id);
  if (!node.parent) node.warning = "父会话位于其他项目";
}

function assignParents(
  group: ProjectGroup<SessionListItem>,
  parents: SessionParents,
) {
  const records = group.sessions.map(
    (session) =>
      ({
        key: `session:${session.id}`,
        session,
        title: "",
        children: [],
        latest: timestampValue(session),
        count: 1,
      }) satisfies SessionNode,
  );
  const local = new Map<string, SessionNode>(
    records.map((node) => [node.session.id, node]),
  );
  const missing = new Map<string, SessionNode>();
  for (const node of records)
    attachParent(node, parents.get(node.session.id), {
      local,
      missing,
      projectKey: group.key,
    });
  return [...local.values(), ...missing.values()];
}

function detachCycle(start: SessionNode) {
  let node: SessionNode | undefined = start;
  do {
    const parent: SessionNode | undefined = node.parent;
    node.parent = undefined;
    node.warning = "父会话关联成环";
    node = parent;
  } while (node && node !== start);
}

function detachCycles(nodes: SessionNode[]) {
  const visited = new Set<SessionNode>();
  for (const start of nodes) {
    const path = new Set<SessionNode>();
    let node: SessionNode | undefined = start;
    while (node && !visited.has(node) && !path.has(node)) {
      path.add(node);
      node = node.parent;
    }
    if (node && path.has(node)) detachCycle(node);
    for (const entry of path) visited.add(entry);
  }
}

function sortNodes(nodes: SessionNode[]) {
  nodes.sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));
}

function summarizeTree(roots: SessionNode[]) {
  const ordered = [...roots];
  // 用迭代顺序反向汇总，避免深层代理链耗尽调用栈。
  for (let index = 0; index < ordered.length; index++)
    ordered.push(...ordered[index].children);
  for (const node of ordered.reverse()) {
    sortNodes(node.children);
    if (!node.parent) continue;
    node.parent.latest = Math.max(node.parent.latest, node.latest);
    node.parent.count += node.count;
  }
  sortNodes(roots);
}

function createForest(
  group: ProjectGroup<SessionListItem>,
  parents: SessionParents,
): SessionProject {
  const nodes = assignParents(group, parents);
  detachCycles(nodes);
  for (const node of nodes) node.parent?.children.push(node);
  const roots = nodes.filter((node) => !node.parent);
  summarizeTree(roots);
  // 顶层还会显示缺失父级的占位行和无法挂接的代理，只统计实际主会话。
  const rootSessionCount = roots.filter(
    ({ session }) =>
      session && !session.agent && !session.guardian && !session.parentThreadId,
  ).length;
  return { ...group, roots, rootSessionCount };
}

export function buildSessionGroups(
  sessions: readonly SessionListItem[],
): SessionProject[] {
  const parents = resolveSessionParents(sessions);
  const groupingSessions = projectSessionsByRoot(sessions, parents);
  return groupSessionsByProject(groupingSessions).map((group) =>
    createForest(group, parents),
  );
}
