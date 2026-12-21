import { useCallback, useMemo, useState } from "react";
import type { HistoryPage, SessionListItem } from "../../types/api.ts";
import { normalizeSessionAgents } from "../../lib/session-identity.ts";

type Children = Map<string, SessionListItem[]>;

function listedParent(existing?: SessionListItem) {
  return existing?.parentThreadId ?? existing?.agent?.parentThreadId;
}

// 仅展开当前列表中已出现的父级，防止临时搜索的代理进入置顶项目。
export function includeRelated(rows: SessionListItem[], children: Children) {
  if (!children.size || !rows.length) return rows;
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const parent of byId.values()) {
    for (const child of children.get(parent.id) ?? []) {
      if (listedParent(byId.get(child.id))) continue;
      byId.set(child.id, {
        ...child,
        projectCwd: parent.projectCwd ?? parent.cwd,
      });
    }
  }
  return [...byId.values()];
}

export function useRelatedSessions(
  pinned: SessionListItem[],
  results: SessionListItem[],
) {
  const [children, setChildren] = useState<Children>(new Map());
  const onRelatedSessions = useCallback((detail: HistoryPage) => {
    const { summary, relatedSessions = [] } = detail;
    const [, ...agents] = normalizeSessionAgents([summary, ...relatedSessions]);
    setChildren((previous) => {
      const current = previous.get(summary.id) ?? [];
      const merged = new Map([...current, ...agents].map((s) => [s.id, s]));
      return new Map(previous).set(summary.id, [...merged.values()]);
    });
  }, []);
  return {
    children,
    onRelatedSessions,
    pinnedSessions: useMemo(
      () => includeRelated(pinned, children),
      [pinned, children],
    ),
    rows: useMemo(() => includeRelated(results, children), [results, children]),
  };
}
