import { useEffect, useMemo, useReducer, useState } from "react";
import { useProjectSearch } from "../../hooks/useProjectSearch.ts";
import type { SessionListItem } from "../../types/api.ts";
import type { SessionTabsState } from "../../types/session.ts";
import {
  createEmptySessionTabs,
  sessionTabsReducer,
} from "../../lib/session-tabs.ts";
import { useSessionRefresh } from "./useSessionRefresh.ts";
import { sessionNavigation } from "./navigation.ts";
import { includeRelated, useRelatedSessions } from "./related-sessions.ts";

// 清空临时搜索或取消置顶后，仅为已打开标签保留原项目的会话关系。
function useWorkspaceSessions(
  tabs: SessionTabsState["tabs"],
  {
    pinnedSessions: pinned,
    rows: results,
    children,
  }: ReturnType<typeof useRelatedSessions>,
) {
  const [retained, setRetained] = useState<SessionListItem[]>([]);
  const sessions = useMemo(() => {
    const rows = new Map(
      [...retained, ...results, ...pinned].map((s) => [s.id, s]),
    );
    return includeRelated([...rows.values()], children);
  }, [retained, pinned, results, children]);
  useEffect(() => {
    const ids = new Set(tabs.map((t) => t.sessionId));
    const paths = new Set(
      sessions.filter((s) => ids.has(s.id)).map((s) => s.projectCwd ?? s.cwd),
    );
    const next = sessions.filter((s) => paths.has(s.projectCwd ?? s.cwd));
    if (
      next.length !== retained.length ||
      next.some((s, i) => s !== retained[i])
    )
      setRetained(next);
  }, [tabs, sessions, retained]);
  return sessions;
}

export function useSessionViewer() {
  const [tabState, dispatchTabs] = useReducer(
    sessionTabsReducer,
    undefined,
    createEmptySessionTabs,
  );
  const refresh = useSessionRefresh(tabState.tabs);
  const projectSearch = useProjectSearch(refresh.listVersion);
  const related = useRelatedSessions(refresh.sessions, projectSearch.rows);
  const sessions = useWorkspaceSessions(tabState.tabs, related);
  const navigation = sessionNavigation({
    tabState,
    dispatchTabs,
    sessions,
  });
  return {
    ...refresh,
    ...navigation,
    tabState,
    dispatchTabs,
    sessions,
    pinnedSessions: related.pinnedSessions,
    projectSearch: { ...projectSearch, rows: related.rows },
    onRelatedSessions: related.onRelatedSessions,
  };
}
