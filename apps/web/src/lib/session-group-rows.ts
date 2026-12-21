import { matchesSession } from "./projects.ts";
import type { SessionNode, SessionProject } from "./session-groups.ts";
import type { SessionListItem } from "../types/api.ts";

interface SidebarEntry {
  key: string;
  group: SessionProject;
  node: SessionNode;
  depth: number;
  last: boolean;
}

export interface SessionRow extends SidebarEntry {
  kind: "session";
  session: SessionListItem;
}

export interface AggregateRow extends SidebarEntry {
  kind: "aggregate";
  expanded: boolean;
  session?: never;
}

export type SidebarRow =
  | SessionRow
  | AggregateRow
  | {
      kind: "project";
      key: string;
      group: SessionProject;
      session?: never;
    };

interface SidebarProjection {
  search: string;
  expanded: ReadonlySet<string>;
  collapsed?: ReadonlySet<string>;
}

interface GroupProjection {
  query: string;
  expanded: ReadonlySet<string>;
  collapsed: boolean;
}

function includeAncestors(node: SessionNode, included: Set<SessionNode>) {
  let ancestor: SessionNode | undefined = node;
  while (ancestor && !included.has(ancestor)) {
    included.add(ancestor);
    ancestor = ancestor.parent;
  }
}

function searchableNodes(group: SessionProject, query: string) {
  const included = new Set<SessionNode>();
  const projectMatches = `${group.name} ${group.cwd || "项目未知"}`
    .toLocaleLowerCase()
    .includes(query);
  const pending = group.roots.map((node) => ({
    node,
    inherited: projectMatches,
  }));
  while (pending.length) {
    const { node, inherited } = pending.pop()!;
    const selfMatches = node.session
      ? matchesSession(node.session, query)
      : node.title.toLocaleLowerCase().includes(query);
    const matches = inherited || selfMatches;
    if (matches) includeAncestors(node, included);
    for (const child of node.children)
      pending.push({ node: child, inherited: matches });
  }
  return included;
}

function nodeRows(
  node: SessionNode,
  group: SessionProject,
  state: { depth: number; expanded: boolean },
): (SessionRow | AggregateRow)[] {
  const base = { key: node.key, group, node, depth: state.depth, last: false };
  const record: SessionRow | undefined = node.session
    ? { ...base, kind: "session", session: node.session }
    : undefined;
  if (!node.children.length && node.parent) return record ? [record] : [];
  const aggregate: AggregateRow = {
    ...base,
    kind: "aggregate",
    key: `aggregate:${node.key}`,
    expanded: state.expanded,
  };
  // 父会话是独立记录，排在聚合项展开列表的首位。
  if (state.expanded && record)
    return [aggregate, { ...record, depth: state.depth + 1 }];
  return [aggregate];
}

function projectGroupRows(
  group: SessionProject,
  options: GroupProjection,
): SidebarRow[] {
  const included = options.query
    ? searchableNodes(group, options.query)
    : undefined;
  if (included?.size === 0) return [];
  const rows: SidebarRow[] = [
    { kind: "project", key: `project:${group.key}`, group },
  ];
  if (options.collapsed) return rows;
  const pending = [...group.roots]
    .reverse()
    .map((node) => ({ node, depth: 0 }));
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (included && !included.has(node)) continue;
    const expanded = options.expanded.has(node.key);
    rows.push(...nodeRows(node, group, { depth, expanded }));
    if (!expanded) continue;
    for (let index = node.children.length - 1; index >= 0; index--) {
      pending.push({ node: node.children[index], depth: depth + 1 });
    }
  }
  return rows;
}

export function projectSidebarRows(
  groups: readonly SessionProject[],
  options: SidebarProjection,
): SidebarRow[] {
  const query = options.search.trim().toLocaleLowerCase();
  return groups.flatMap((group) => {
    const rows = projectGroupRows(group, {
      expanded: options.expanded,
      query,
      collapsed: !!options.collapsed?.has(group.key),
    });
    const last = rows.at(-1);
    if (last && last.kind !== "project") last.last = true;
    return rows;
  });
}
