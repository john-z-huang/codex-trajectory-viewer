import {
  groupSessionsByProject,
  matchesSession,
  timestampValue,
} from "./projects.ts";
import type { SessionListItem } from "../types/api.ts";
import type { ProjectGroup } from "../types/session.ts";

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
}

export type SidebarRow =
  | { kind: "project"; key: string; group: SessionProject; session?: never }
  | {
      kind: "session" | "aggregate";
      key: string;
      group: SessionProject;
      node: SessionNode;
      session?: SessionListItem;
      depth: number;
      expanded: boolean;
      last: boolean;
    };

function indexThreads(sessions: readonly SessionListItem[]) {
  const index = new Map<string, SessionListItem[]>();
  for (const session of sessions) {
    if (!session.sessionId) continue;
    const entries = index.get(session.sessionId) ?? [];
    entries.push(session);
    index.set(session.sessionId, entries);
  }
  return index;
}

function assignParents(
  nodes: SessionNode[],
  threads: Map<string, SessionListItem[]>,
  projectKey: string,
) {
  const local = new Map(nodes.map((node) => [node.session?.id, node]));
  const missing = new Map<string, SessionNode>();
  for (const node of nodes) {
    const agent = node.session?.agent;
    const parentThreadId =
      node.session?.parentThreadId ?? agent?.parentThreadId;
    if (!parentThreadId) continue;
    if (agent?.conflict) {
      node.warning = "父会话关联冲突";
      continue;
    }
    const candidates = threads.get(parentThreadId) ?? [];
    if (candidates.length > 1) {
      node.warning = "父会话 ID 重复，无法确定关联";
      continue;
    }
    const parent = candidates[0];
    if (parent) {
      node.parent = local.get(parent.id);
      if (!node.parent) node.warning = "父会话位于其他项目";
      continue;
    }
    let placeholder = missing.get(parentThreadId);
    if (!placeholder) {
      placeholder = {
        key: `missing:${projectKey}:${parentThreadId}`,
        title: `父会话未发现：${parentThreadId}`,
        children: [],
        latest: 0,
        count: 0,
      };
      missing.set(parentThreadId, placeholder);
    }
    node.parent = placeholder;
  }
  return [...nodes, ...missing.values()];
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
    if (node && path.has(node)) {
      const cycleStart = node;
      do {
        const parent: SessionNode | undefined = node.parent;
        node.parent = undefined;
        node.warning = "父会话关联成环";
        node = parent;
      } while (node && node !== cycleStart);
    }
    for (const entry of path) visited.add(entry);
  }
}

function sortNodes(nodes: SessionNode[]) {
  nodes.sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));
}

function createForest(
  group: ProjectGroup<SessionListItem>,
  threads: Map<string, SessionListItem[]>,
) {
  const records: SessionNode[] = group.sessions.map((session) => ({
    key: `session:${session.id}`,
    session,
    title: "",
    children: [],
    latest: timestampValue(session),
    count: 1,
  }));
  const nodes = assignParents(records, threads, group.key);
  detachCycles(nodes);
  for (const node of nodes) node.parent?.children.push(node);
  const roots = nodes.filter((node) => !node.parent);
  const ordered = [...roots];
  // 显式遍历避免深层子代理链耗尽调用栈。
  for (let index = 0; index < ordered.length; index++)
    ordered.push(...ordered[index].children);
  for (const node of ordered.reverse()) {
    sortNodes(node.children);
    if (!node.parent) continue;
    node.parent.latest = Math.max(node.parent.latest, node.latest);
    node.parent.count += node.count;
  }
  sortNodes(roots);
  return { ...group, roots };
}

export function buildSessionGroups(
  sessions: readonly SessionListItem[],
): SessionProject[] {
  const threads = indexThreads(sessions);
  const projects = new Map<SessionListItem, string | undefined>();
  const groupingSessions = sessions.map((session) => {
    const projectCwd =
      sessionProjectCwd(session, { threads, projects }) ?? session.cwd ?? "";
    return { ...session, projectCwd };
  });
  return groupSessionsByProject(groupingSessions).map((group) =>
    createForest(group, threads),
  );
}

function sessionProjectCwd(
  session: SessionListItem,
  context: {
    threads: Map<string, SessionListItem[]>;
    projects: Map<SessionListItem, string | undefined>;
  },
): string | undefined {
  let ancestor = session;
  const visited = new Set<SessionListItem>();
  let projectCwd: string | undefined;
  // 所有子会话先沿父 ID 找到根项目；缓存结果，避免深层代理链重复遍历。
  while (!visited.has(ancestor)) {
    if (context.projects.has(ancestor)) {
      projectCwd = context.projects.get(ancestor);
      break;
    }
    visited.add(ancestor);
    const parentId = ancestor.parentThreadId ?? ancestor.agent?.parentThreadId;
    const candidates =
      parentId && !ancestor.agent?.conflict
        ? context.threads.get(parentId)
        : undefined;
    if (candidates?.length !== 1) {
      // 父记录缺失时没有可用的根 cwd，同父记录统一归入“项目未知”。
      projectCwd =
        parentId && !ancestor.agent?.conflict && !candidates?.length
          ? ""
          : (ancestor.cwd ?? "");
      break;
    }
    ancestor = candidates[0];
  }
  for (const entry of visited) context.projects.set(entry, projectCwd);
  return projectCwd;
}

function searchableNodes(
  group: SessionProject,
  query: string,
): Set<SessionNode> {
  const included = new Set<SessionNode>();
  const projectMatches = `${group.name} ${group.cwd || "项目未知"}`
    .toLocaleLowerCase()
    .includes(query);
  const stack = group.roots.map((node) => ({
    node,
    inherited: projectMatches,
  }));
  while (stack.length) {
    const { node, inherited } = stack.pop()!;
    const matches =
      inherited ||
      (node.session
        ? matchesSession(node.session, query)
        : node.title.toLocaleLowerCase().includes(query));
    if (matches) {
      let ancestor: SessionNode | undefined = node;
      while (ancestor && !included.has(ancestor)) {
        included.add(ancestor);
        ancestor = ancestor.parent;
      }
    }
    stack.push(
      ...node.children.map((child) => ({ node: child, inherited: matches })),
    );
  }
  return included;
}

interface SidebarProjection {
  search: string;
  expanded: ReadonlySet<string>;
}

function nodeRows(
  node: SessionNode,
  group: SessionProject,
  state: { depth: number; expanded: boolean },
): Exclude<SidebarRow, { kind: "project" }>[] {
  const record = {
    kind: "session" as const,
    key: node.key,
    group,
    node,
    session: node.session,
    ...state,
    last: false,
  };
  // 顶层会话即使没有子代理，也通过聚合项进入。
  if (!node.children.length && node.parent) return [record];
  const aggregate = {
    ...record,
    kind: "aggregate" as const,
    key: `aggregate:${node.key}`,
    session: undefined,
  };
  // 聚合项只负责展开；父会话作为组内独立记录，始终排在首位。
  return state.expanded && node.session
    ? [aggregate, { ...record, depth: state.depth + 1 }]
    : [aggregate];
}

export function projectSidebarRows(
  groups: readonly SessionProject[],
  options: SidebarProjection,
): SidebarRow[] {
  const query = options.search.trim().toLocaleLowerCase();
  const rows: SidebarRow[] = [];
  for (const group of groups) {
    const included = query ? searchableNodes(group, query) : null;
    if (included?.size === 0) continue;
    rows.push({ kind: "project", key: `project:${group.key}`, group });
    const stack = [...group.roots]
      .reverse()
      .map((node) => ({ node, depth: 0 }));
    const start = rows.length;
    while (stack.length) {
      const { node, depth } = stack.pop()!;
      if (included && !included.has(node)) continue;
      const expanded = options.expanded.has(node.key);
      rows.push(...nodeRows(node, group, { depth, expanded }));
      if (expanded)
        stack.push(
          ...[...node.children]
            .reverse()
            .map((child) => ({ node: child, depth: depth + 1 })),
        );
    }
    const last = rows.at(-1);
    if (rows.length > start && last && last.kind !== "project")
      last.last = true;
  }
  return rows;
}
