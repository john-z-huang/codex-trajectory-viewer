import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FocusEvent, KeyboardEvent } from "react";
import {
  buildSessionGroups,
  projectSidebarRows,
} from "../../lib/session-groups.ts";
import { SessionListRow } from "./SessionListRow.tsx";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import { useVirtualWindow } from "../../hooks/useVirtualWindow.ts";
import { groupSessionsByProject } from "../../lib/projects.ts";
import type { SessionListItem } from "../../types/api.ts";

export interface SessionSearchProps {
  sessions: readonly SessionListItem[];
  activeSessionId?: string;
  onOpenSession(sessionId: string): void;
  onRefresh(): void | Promise<void>;
  loading: boolean;
}
interface SidebarFocus {
  key: string | undefined;
  index: number;
}

const SIDEBAR_OVERSCAN_PX = 420;
const SIDEBAR_MAX_MOUNTED_ROWS = 100;
const SIDEBAR_ESTIMATED_ROW_HEIGHT = 82;

export function SessionSearch({
  sessions,
  activeSessionId,
  onOpenSession,
  onRefresh,
  loading,
}: SessionSearchProps) {
  const [search, setSearch] = useState("");
  const projectGroups = useMemo(() => buildSessionGroups(sessions), [sessions]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  function toggleGroup(key: string) {
    pendingFocusKey.current =
      rows.find((row) => row.kind === "aggregate" && row.node.key === key)
        ?.key ?? null;
    setFocusVersion((current) => current + 1);
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const previousSearchRef = useRef(search);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowRefCallbacks = useRef(
    new Map<string, (node: HTMLDivElement | null) => void>(),
  );
  const pendingFocusKey = useRef<string | null>(null);
  const lastFocusedRef = useRef<SidebarFocus | null>(null);
  const [focusVersion, setFocusVersion] = useState(0);
  const rows = useMemo(
    () => projectSidebarRows(projectGroups, { search, expanded }),
    [projectGroups, search, expanded],
  );
  const rowKeys = useMemo(() => rows.map((row) => row.key), [rows]);
  const getScrollElement = useCallback(() => listRef.current, []);
  const getMetrics = useCallback(
    (_list: HTMLElement, scrollElement: HTMLElement) => ({
      scrollTop: scrollElement.scrollTop,
      viewportHeight: scrollElement.clientHeight,
    }),
    [],
  );
  const virtualWindow = useVirtualWindow({
    itemKeys: rowKeys,
    getScrollElement,
    getMetrics,
    estimatedHeight: SIDEBAR_ESTIMATED_ROW_HEIGHT,
    overscanPx: SIDEBAR_OVERSCAN_PX,
    maxItems: SIDEBAR_MAX_MOUNTED_ROWS,
  });
  const setListRef = useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      virtualWindow.listRef.current = node;
    },
    [virtualWindow.listRef],
  );
  const getRowRef = useCallback(
    (key: string) => {
      let callback = rowRefCallbacks.current.get(key);
      if (callback) return callback;
      callback = (node) => {
        virtualWindow.registerItem(key, node);
        if (!node) rowRefCallbacks.current.delete(key);
      };
      rowRefCallbacks.current.set(key, callback);
      return callback;
    },
    [virtualWindow.registerItem],
  );

  useLayoutEffect(() => {
    virtualWindow.scrollToTop();
  }, [search]);

  useEffect(() => {
    if (previousSearchRef.current === search) return undefined;
    previousSearchRef.current = search;
    const resultCount = groupSessionsByProject(
      projectGroups.flatMap((group) => group.sessions),
      search,
    ).reduce((count, group) => count + group.sessions.length, 0);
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

  useLayoutEffect(() => {
    const list = listRef.current;
    const pendingKey = pendingFocusKey.current;
    if (pendingKey) {
      pendingFocusKey.current = null;
      const button = [
        ...(list?.querySelectorAll<HTMLButtonElement>(
          ".session-item, .session-toggle:not(:disabled)",
        ) ?? []),
      ].find((candidate) => candidate.dataset.sidebarKey === pendingKey);
      button?.focus({ preventScroll: true });
      return;
    }

    if (globalThis.document?.activeElement !== globalThis.document?.body)
      return;
    const lastFocused = lastFocusedRef.current;
    if (!list || !lastFocused) return;
    const focusedKeyStillExistsAtIndex =
      rowKeys[lastFocused.index] === lastFocused.key;
    if (
      focusedKeyStillExistsAtIndex &&
      lastFocused.index >= virtualWindow.range.start &&
      lastFocused.index < virtualWindow.range.end
    )
      return;
    const nextButton = [
      ...list.querySelectorAll<HTMLButtonElement>(
        ".session-item, .session-toggle:not(:disabled)",
      ),
    ][0];
    if (nextButton) {
      nextButton.focus({ preventScroll: true });
      lastFocusedRef.current = {
        key: nextButton.dataset.sidebarKey,
        index: Number(nextButton.dataset.sidebarIndex),
      };
    } else {
      list.focus();
    }
  }, [
    focusVersion,
    rowKeys,
    virtualWindow.range.start,
    virtualWindow.range.end,
  ]);

  function nextSessionRow(startIndex: number, direction: number): number {
    let index = startIndex;
    while (index >= 0 && index < rows.length) {
      if (rows[index].kind !== "project") return index;
      index += direction;
    }
    return -1;
  }

  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const direction =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const isHome = event.key === "Home";
    const isEnd = event.key === "End";
    if (!direction && !isHome && !isEnd) return;

    const button = (event.target as Element).closest<HTMLButtonElement>(
      ".session-item, .session-toggle",
    );
    let targetIndex: number;
    if (isHome) targetIndex = nextSessionRow(0, 1);
    else if (isEnd) targetIndex = nextSessionRow(rows.length - 1, -1);
    else {
      const current = button ? Number(button.dataset.sidebarIndex) : -1;
      if (!button && activeSessionId) {
        const selectedIndex = rows.findIndex(
          (row) => row.session?.id === activeSessionId,
        );
        targetIndex = nextSessionRow(selectedIndex + direction, direction);
      } else if (!button) {
        targetIndex = nextSessionRow(
          direction > 0 ? 0 : rows.length - 1,
          direction,
        );
      } else {
        targetIndex = nextSessionRow(current + direction, direction);
      }
    }
    if (targetIndex < 0) return;
    event.preventDefault();
    pendingFocusKey.current = rows[targetIndex].key;
    setFocusVersion((current) => current + 1);
    virtualWindow.scrollToIndex(targetIndex, "center");
  }

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      ".session-item, .session-toggle",
    );
    if (!button) return;
    lastFocusedRef.current = {
      key: button.dataset.sidebarKey,
      index: Number(button.dataset.sidebarIndex),
    };
  }

  const start = Math.min(virtualWindow.range.start, rows.length);
  const end = Math.min(virtualWindow.range.end, rows.length);
  const mountedRows = rows.slice(start, end);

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
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          placeholder="搜索项目或会话"
        />
      </label>
      <div
        className="session-list"
        ref={setListRef}
        role="list"
        aria-label="项目和会话列表"
        aria-setsize={rows.length}
        tabIndex={0}
        onKeyDown={handleListKeyDown}
        onFocusCapture={handleFocus}
      >
        <div
          className="sidebar-virtual-spacer"
          role="presentation"
          aria-hidden="true"
          style={{ height: virtualWindow.range.offsetTop }}
        />
        {mountedRows.map((row, offset) => {
          const index = start + offset;
          if (row.kind === "project") {
            const group = row.group;
            return (
              <div
                className="project-group-row project-group-heading-row"
                key={row.key}
                data-virtual-key={row.key}
                data-virtual-index={index}
                data-sidebar-index={index}
                role="listitem"
                aria-setsize={rows.length}
                aria-posinset={index + 1}
                ref={getRowRef(row.key)}
              >
                <div
                  className="project-heading"
                  title={group.cwd || "项目未知"}
                >
                  <span className="project-heading-copy">
                    <strong>{group.name}</strong>
                    <small>{group.cwd || "工作目录未知"}</small>
                  </span>
                  <span>{group.sessions.length}</span>
                </div>
              </div>
            );
          }

          return (
            <SessionListRow
              key={row.key}
              row={row}
              index={index}
              size={rows.length}
              activeSessionId={activeSessionId}
              onOpenSession={onOpenSession}
              onToggle={toggleGroup}
              rowRef={getRowRef(row.key)}
            />
          );
        })}
        <div
          className="sidebar-virtual-spacer"
          role="presentation"
          aria-hidden="true"
          style={{ height: virtualWindow.range.offsetBottom }}
        />
        {!rows.length && (
          <p className="empty-list">
            {search ? "没有匹配的项目或会话" : "未发现会话记录"}
          </p>
        )}
      </div>
    </>
  );
}
