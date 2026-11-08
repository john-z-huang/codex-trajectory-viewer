import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildSessionGroups,
  projectSidebarRows,
} from "../../lib/session-groups.ts";
import type { SessionProject } from "../../lib/session-groups.ts";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import { groupSessionsByProject } from "../../lib/projects.ts";
import type { SessionListItem } from "../../types/api.ts";
import { SessionSearchList } from "./SessionSearchList.tsx";
import { useSidebarWindow } from "./useSidebarWindow.ts";
import { useSidebarNavigation } from "./useSidebarNavigation.ts";

export interface SessionSearchProps {
  sessions: readonly SessionListItem[];
  activeSessionId?: string;
  onOpenSession(sessionId: string): void;
  onRefresh(): void | Promise<void>;
  loading: boolean;
}

function useFilterLog(groups: readonly SessionProject[], search: string) {
  const previousSearch = useRef(search);
  useEffect(() => {
    if (previousSearch.current === search) return;
    previousSearch.current = search;
    const sessions = groups.flatMap((group) => group.sessions);
    const resultCount = groupSessionsByProject(sessions, search).reduce(
      (count, group) => count + group.sessions.length,
      0,
    );
    const operationId = createLogId();
    const timer = globalThis.setTimeout(() => {
      browserLogger.log(
        "browser_filter",
        {
          data_source: "list",
          query_length: search.length,
          result_count: resultCount,
          hidden_count: Math.max(0, sessions.length - resultCount),
          operation_id: operationId,
        },
        { operation_id: operationId },
      );
    }, 300);
    return () => globalThis.clearTimeout(timer);
  }, [search]);
}

interface SearchHeaderProps {
  search: string;
  loading: boolean;
  onSearch(value: string): void;
  onRefresh(): void | Promise<void>;
}

function SearchHeader({
  search,
  loading,
  onSearch,
  onRefresh,
}: SearchHeaderProps) {
  return (
    <>
      <div className="side-heading">
        <span>会话</span>
        <button
          className="icon-button"
          onClick={onRefresh}
          disabled={loading}
          aria-label="刷新会话"
          title="刷新会话"
        >
          ↻
        </button>
      </div>
      <label className="search-box">
        <span>⌕</span>
        <input
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="搜索项目或会话"
        />
      </label>
    </>
  );
}

export function SessionSearch(props: SessionSearchProps) {
  const { sessions, activeSessionId } = props;
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const projects = useMemo(() => buildSessionGroups(sessions), [sessions]);
  const rows = useMemo(
    () => projectSidebarRows(projects, { search, expanded }),
    [projects, search, expanded],
  );
  const viewport = useSidebarWindow(rows, search);
  const navigation = useSidebarNavigation({
    rows,
    activeSessionId,
    listRef: viewport.listRef,
    virtualWindow: viewport.virtualWindow,
  });
  useFilterLog(projects, search);
  function toggleGroup(key: string) {
    navigation.focusRow(`aggregate:${key}`);
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  return (
    <>
      <SearchHeader
        search={search}
        loading={props.loading}
        onSearch={setSearch}
        onRefresh={props.onRefresh}
      />
      <SessionSearchList
        rows={rows}
        search={search}
        activeSessionId={activeSessionId}
        viewport={viewport}
        navigation={navigation}
        onOpenSession={props.onOpenSession}
        onToggle={toggleGroup}
      />
    </>
  );
}
