import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ChangeEventHandler,
  ComponentProps,
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
} from "react";
import type {
  TimelineDisplayFields,
  ReadingState,
  BodyCursor,
} from "../types/timeline.ts";
import type { ConversationTypeOption } from "../types/session.ts";
import type { RolloutMetadataDto } from "../types/api.ts";
import { DEFAULT_VIRTUAL_ITEM_HEIGHT } from "../lib/virtual-window.ts";
import { useVirtualWindow } from "../hooks/useVirtualWindow.ts";
import {
  TimelineEventCard,
  type RevisionStaleHandler,
  type RawOffsetMode,
} from "./TimelineEventCard.tsx";
import { ConversationTypeFilter } from "./ConversationTypeFilter.tsx";
import {
  JSONL_RECORD_TYPES,
  recordFilterType,
} from "../lib/conversation-types.ts";
import { browserLogger, createLogId } from "../lib/logger.ts";

type Alignment = "start" | "center" | "end";
type NavigationAction = "jump" | "page";
interface NavigationOptions {
  operationId?: string;
}
type NavigateLine = (
  line: number,
  align?: Alignment,
  moveFocus?: boolean,
  action?: NavigationAction,
  operationId?: string,
) => void;
interface PendingNavigation {
  lineNumber: number;
  align: Alignment;
  moveFocus: boolean;
  pageRequested: boolean;
  operationId?: string;
}
export interface TimelineProps {
  entries: readonly TimelineDisplayFields[];
  rollout?:
    | (Omit<Partial<RolloutMetadataDto>, "revision"> & {
        revision?: string | number;
      })
    | null;
  currentLine?: number;
  pageLoading?: boolean;
  searchLoading?: boolean;
  sessionId?: string;
  active?: boolean;
  onNavigateLine?: (line: number, options?: NavigationOptions) => unknown;
  onSearch?: (
    query: string,
    afterLine: number,
    options?: NavigationOptions,
  ) => number | null | undefined | Promise<number | null | undefined>;
  onRevisionStale?: RevisionStaleHandler;
  source?: "jsonl" | "sqlite";
  recordTypes?: readonly ConversationTypeOption[];
  tabId?: string;
}
interface TimelineToolbarProps {
  totalLines: number;
  currentPage: number;
  totalPages: number;
  pageSize: number;
  startLine: number;
  pageLoading: boolean;
  searchLoading: boolean;
  jumpValue: string;
  findQuery: string;
  findStatus: string;
  onJumpValueChange: (value: string) => void;
  onFindQueryChange: ChangeEventHandler<HTMLInputElement>;
  onJumpSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onFindSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onNavigateLine: NavigateLine;
  filterProps: ComponentProps<typeof ConversationTypeFilter>;
  source?: "jsonl" | "sqlite";
}

const TIMELINE_OVERSCAN_PX = 520;
const TIMELINE_MAX_MOUNTED_CARDS = 100;

function entryKey(entry: TimelineDisplayFields): string {
  const revision = entry.originalLocator?.revision;
  return revision
    ? `${revision}:${entry.lineNumber}`
    : String(entry.lineNumber);
}

function hasEntryText(entry: TimelineDisplayFields, query: string): boolean {
  const candidates = [
    entry.text,
    ...(entry.contentParts ?? []).map((part) => part.text),
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.includes(query)) return true;
  }
  return false;
}

const EMPTY_BODY_CURSOR = Object.freeze({
  pageIndex: 0,
  partIndex: 0,
  fragmentIndex: 0,
});
const EMPTY_RAW_OFFSET_HISTORY = Object.freeze([]);
const EMPTY_READING_STATE = Object.freeze({
  collapsed: false,
  rawExpanded: false,
  bodyCursor: EMPTY_BODY_CURSOR,
  rawOffset: 0,
  rawOffsetHistory: EMPTY_RAW_OFFSET_HISTORY,
});

function defaultReadingState(): ReadingState {
  return {
    collapsed: false,
    rawExpanded: false,
    bodyCursor: EMPTY_BODY_CURSOR,
    rawOffset: 0,
    rawOffsetHistory: [],
  };
}

function timelineMetrics(list: HTMLElement, panel: HTMLElement) {
  const listRect = list.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const topInViewport = listRect.top - panelRect.top;
  const visibleTop = Math.max(0, -topInViewport);
  const listHeight = list.clientHeight || listRect.height;
  const visibleBottom = Math.max(
    0,
    Math.min(
      listHeight || Number.MAX_SAFE_INTEGER,
      panelRect.height - topInViewport,
    ),
  );
  return {
    scrollTop: visibleTop,
    viewportHeight: Math.max(0, visibleBottom - visibleTop),
  };
}

function TimelineToolbar({
  totalLines,
  currentPage,
  totalPages,
  pageSize,
  startLine,
  pageLoading,
  searchLoading,
  jumpValue,
  onJumpValueChange,
  findQuery,
  onFindQueryChange,
  findStatus,
  onJumpSubmit,
  onFindSubmit,
  onNavigateLine,
  filterProps,
  source = "jsonl",
}: TimelineToolbarProps) {
  const sqlite = source === "sqlite";
  const toolbarId = useId();
  const ordinalInputId = `timeline-ordinal-${toolbarId}`;
  const findInputId = `timeline-find-${toolbarId}`;

  return (
    <div className="timeline-label timeline-toolbar">
      <div className="timeline-heading">
        <h2>{sqlite ? "历史对话" : "运行记录"}</h2>
        <span>
          {sqlite ? "按 SQLite 记录顺序" : "按 JSONL 物理行顺序"} · {totalLines}{" "}
          {sqlite ? "条" : "行"} · 第 {currentPage} / {totalPages} 页
        </span>
      </div>
      <div className="timeline-navigation" aria-label="时间线导航">
        <button
          type="button"
          onClick={() => onNavigateLine(1, "start", false, "jump")}
          disabled={!totalLines || pageLoading}
          aria-label="回到会话开始处"
        >
          ↑ 开始
        </button>
        <button
          type="button"
          onClick={() =>
            onNavigateLine(
              Math.max(1, startLine - pageSize),
              "start",
              false,
              "page",
            )
          }
          disabled={!totalLines || pageLoading || currentPage <= 1}
          aria-label="上一页"
        >
          上一页
        </button>
        <button
          type="button"
          onClick={() =>
            onNavigateLine(
              Math.min(totalLines, startLine + pageSize),
              "start",
              false,
              "page",
            )
          }
          disabled={!totalLines || pageLoading || currentPage >= totalPages}
          aria-label="下一页"
        >
          下一页
        </button>
        <button
          type="button"
          onClick={() => onNavigateLine(totalLines, "end", false, "jump")}
          disabled={!totalLines || pageLoading}
          aria-label="跳转到会话末尾"
        >
          ↓ 末尾
        </button>
        <form className="timeline-jump" onSubmit={onJumpSubmit}>
          <label htmlFor={ordinalInputId}>
            {sqlite ? "记录序号" : "原始行号"}
          </label>
          <input
            id={ordinalInputId}
            type="number"
            min="1"
            max={totalLines}
            value={jumpValue}
            onChange={(event) => onJumpValueChange(event.target.value)}
            aria-label={sqlite ? "跳转到记录序号" : "跳转到原始行号"}
          />
          <button type="submit" disabled={!totalLines || pageLoading}>
            跳转
          </button>
        </form>
        <form className="timeline-find" onSubmit={onFindSubmit}>
          <label htmlFor={findInputId}>
            {sqlite ? "查找历史对话" : "查找轨迹内容"}
            （区分大小写，最多256字符）
          </label>
          <input
            id={findInputId}
            type="search"
            maxLength={256}
            value={findQuery}
            onChange={onFindQueryChange}
            placeholder="原文文本（区分大小写）"
          />
          <button
            type="submit"
            disabled={!totalLines || pageLoading || searchLoading}
          >
            {searchLoading ? "查找中…" : "查找下一个"}
          </button>
        </form>
        <span
          className="timeline-navigation-status"
          role="status"
          aria-live="polite"
        >
          {findStatus}
        </span>
      </div>
      <ConversationTypeFilter {...filterProps} />
    </div>
  );
}

export function Timeline({
  entries: pageEntries,
  rollout,
  currentLine = 1,
  pageLoading = false,
  searchLoading = false,
  sessionId,
  active = true,
  onNavigateLine,
  onSearch,
  onRevisionStale,
  source = "jsonl",
  recordTypes = JSONL_RECORD_TYPES,
  tabId,
}: TimelineProps) {
  const unit = source === "sqlite" ? "条" : "行";
  const [hiddenTypes, setHiddenTypes] = useState(() => new Set<string>());
  const entries = useMemo(
    () =>
      pageEntries.filter(
        (entry) =>
          !hiddenTypes.has(
            recordFilterType(entry.filterType ?? entry.kind, recordTypes),
          ),
      ),
    [pageEntries, hiddenTypes, recordTypes],
  );
  const entryKeys = useMemo(() => entries.map(entryKey), [entries]);
  const revision =
    rollout?.revision ?? pageEntries[0]?.originalLocator?.revision ?? "";
  const totalLines = Number.isSafeInteger(rollout?.totalLines)
    ? rollout!.totalLines!
    : pageEntries.length;
  const pageSize =
    Number.isSafeInteger(rollout?.pageSize) && rollout!.pageSize! > 0
      ? rollout!.pageSize!
      : 32;
  const currentPage =
    totalLines > 0
      ? Math.floor(
          ((rollout?.startLine || pageEntries[0]?.lineNumber || 1) - 1) /
            pageSize,
        ) + 1
      : 0;
  const totalPages = totalLines > 0 ? Math.ceil(totalLines / pageSize) : 0;
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef(active);
  const observerGenerationRef = useRef(0);
  const readingStateRef = useRef(new Map<number, ReadingState>());
  const readingScopeRef = useRef(revision);
  const focusedEntryRef = useRef<{ lineNumber: number; index: number } | null>(
    null,
  );
  const pendingFocusRef = useRef<{ lineNumber: number } | null>(null);
  const pendingNavigationRef = useRef<PendingNavigation | null>(null);
  const pendingCenterEntryId = useRef<string | null>(null);
  const findCursorRef = useRef(-1);
  const lastFindQueryRef = useRef("");
  const findRequestRef = useRef(0);
  const [readingRevision, setReadingRevision] = useState(0);
  const [visibleEntryIds, setVisibleEntryIds] = useState(
    () => new Set<string>(),
  );
  const [findQuery, setFindQuery] = useState("");
  const [findStatus, setFindStatus] = useState("");
  const [jumpValue, setJumpValue] = useState("");
  const [focusRequest, setFocusRequest] = useState(0);
  activeRef.current = active;
  const getScrollElement = useCallback(
    () =>
      timelineRef.current?.closest<HTMLElement>(".session-tab-panel") ?? null,
    [],
  );
  const getMetrics = useCallback(
    (list: HTMLElement, panel: HTMLElement) => timelineMetrics(list, panel),
    [],
  );
  const virtualWindow = useVirtualWindow({
    itemKeys: entryKeys,
    getScrollElement,
    getMetrics,
    enabled: active,
    estimatedHeight: DEFAULT_VIRTUAL_ITEM_HEIGHT,
    overscanPx: TIMELINE_OVERSCAN_PX,
    maxItems: TIMELINE_MAX_MOUNTED_CARDS,
  });
  const setTimelineRef = useCallback(
    (node: HTMLDivElement | null) => {
      timelineRef.current = node;
      virtualWindow.listRef.current = node;
    },
    [virtualWindow.listRef],
  );

  useEffect(() => {
    if (readingScopeRef.current !== revision) {
      findRequestRef.current += 1;
      findCursorRef.current = -1;
      setFindStatus("");
      for (const [lineNumber, state] of readingStateRef.current) {
        if (lineNumber > totalLines) {
          readingStateRef.current.delete(lineNumber);
          continue;
        }
        if (
          state.rawOffset !== 0 ||
          (state.rawOffsetHistory?.length ?? 0) > 0
        ) {
          readingStateRef.current.set(lineNumber, {
            ...state,
            rawOffset: 0,
            rawOffsetHistory: EMPTY_RAW_OFFSET_HISTORY,
          });
        }
      }
      readingScopeRef.current = revision;
      pendingCenterEntryId.current = null;
      pendingNavigationRef.current = null;
      setReadingRevision((current) => current + 1);
    }
    setVisibleEntryIds((current) => {
      const liveIds = new Set(entryKeys);
      const next = new Set(
        [...current].filter((entryId) => liveIds.has(entryId)),
      );
      return next.size === current.size ? current : next;
    });
  }, [entryKeys, revision]);

  useEffect(
    () => () => {
      findRequestRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    const timeline = timelineRef.current;
    const panel = getScrollElement();
    const Observer = globalThis.IntersectionObserver;
    if (!active || !timeline || !panel || !Observer) {
      observerGenerationRef.current += 1;
      if (!active) setVisibleEntryIds(new Set<string>());
      return undefined;
    }

    const generation = observerGenerationRef.current + 1;
    observerGenerationRef.current = generation;
    const mountedIds = new Set(
      [...timeline.querySelectorAll<HTMLElement>(".event-card")].map(
        (card) => card.dataset.eventKey!,
      ),
    );
    setVisibleEntryIds((current) => {
      const next = new Set(
        [...current].filter((entryId) => mountedIds.has(entryId)),
      );
      return next.size === current.size ? current : next;
    });

    const observer = new Observer(
      (observations) => {
        if (observerGenerationRef.current !== generation) return;
        setVisibleEntryIds((current) => {
          let next = current;
          for (const observation of observations) {
            const eventId = (observation.target as HTMLElement).dataset
              .eventKey!;
            const visible =
              observation.isIntersecting && observation.intersectionRatio > 0;
            if (visible === current.has(eventId)) continue;
            if (next === current) next = new Set(current);
            if (visible) next.add(eventId);
            else next.delete(eventId);
          }
          return next;
        });
      },
      { root: panel, threshold: 0 },
    );

    timeline
      .querySelectorAll<HTMLElement>(".event-card")
      .forEach((card) => observer.observe(card));
    return () => {
      observer.disconnect();
      if (observerGenerationRef.current === generation)
        observerGenerationRef.current += 1;
    };
  }, [
    active,
    entryKeys,
    getScrollElement,
    virtualWindow.range.start,
    virtualWindow.range.end,
  ]);

  useLayoutEffect(() => {
    if (!active) return;
    const pendingNavigation = pendingNavigationRef.current;
    if (pendingNavigation) {
      const index = entries.findIndex(
        (entry) => entry.lineNumber === pendingNavigation.lineNumber,
      );
      if (index >= 0) {
        pendingNavigationRef.current = null;
        virtualWindow.scrollToIndex(index, pendingNavigation.align);
        if (pendingNavigation.moveFocus) {
          pendingFocusRef.current = {
            lineNumber: pendingNavigation.lineNumber,
          };
          setFocusRequest((current) => current + 1);
        }
      } else if (
        pageEntries.some(
          (entry) => entry.lineNumber === pendingNavigation.lineNumber,
        )
      ) {
        pendingNavigationRef.current = null;
        pendingFocusRef.current = null;
        setFindStatus(
          `第 ${pendingNavigation.lineNumber} ${unit}已被类型筛选隐藏，请调整显示类型。`,
        );
      } else if (!pendingNavigation.pageRequested && onNavigateLine) {
        pendingNavigationRef.current = {
          ...pendingNavigation,
          pageRequested: true,
        };
        void onNavigateLine(pendingNavigation.lineNumber, {
          operationId: pendingNavigation.operationId,
        });
      }
    }

    const entryId = pendingCenterEntryId.current;
    if (!entryId) return;
    pendingCenterEntryId.current = null;

    const card = [
      ...(timelineRef.current?.querySelectorAll<HTMLElement>(".event-card") ??
        []),
    ].find((candidate) => candidate.dataset.eventKey === entryId);
    const panel = card?.closest<HTMLElement>(".session-tab-panel");
    if (!card || !panel) return;

    const panelRect = panel.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const viewportHeight = panel.clientHeight || panelRect.height;
    const targetTop =
      panel.scrollTop +
      cardRect.top -
      panelRect.top -
      (viewportHeight - cardRect.height) / 2;
    const maxScrollTop = Math.max(0, panel.scrollHeight - viewportHeight);
    panel.scrollTo({
      top: Math.max(0, Math.min(targetTop, maxScrollTop)),
      behavior: "smooth",
    });
  }, [
    active,
    entries,
    pageEntries,
    onNavigateLine,
    readingRevision,
    virtualWindow.scrollToIndex,
    unit,
  ]);

  useLayoutEffect(() => {
    if (!active) return;
    const pending = pendingFocusRef.current;
    if (pending) {
      pendingFocusRef.current = null;
      const card = [
        ...(timelineRef.current?.querySelectorAll<HTMLElement>(".event-card") ??
          []),
      ].find(
        (candidate) =>
          Number(candidate.dataset.lineNumber) === pending.lineNumber,
      );
      card?.focus({ preventScroll: true });
      return;
    }

    const activeElement = globalThis.document?.activeElement;
    if (activeElement !== globalThis.document?.body) return;
    const focused = focusedEntryRef.current;
    if (!focused) return;
    const focusedIndex = entries.findIndex(
      (entry) => entry.lineNumber === focused.lineNumber,
    );
    if (
      focusedIndex >= virtualWindow.range.start &&
      focusedIndex < virtualWindow.range.end
    )
      return;
    const index = Math.max(
      virtualWindow.range.start,
      Math.min(virtualWindow.range.end - 1, focused.index),
    );
    const card = [
      ...(timelineRef.current?.querySelectorAll<HTMLElement>(".event-card") ??
        []),
    ].find((candidate) => Number(candidate.dataset.entryIndex) === index);
    // The replacement can be an overscan card above the viewport. Restoring
    // keyboard focus must not undo a user's scroll to the next records.
    card?.focus({ preventScroll: true });
    if (card)
      focusedEntryRef.current = {
        lineNumber: Number(card.dataset.lineNumber),
        index,
      };
  }, [
    active,
    focusRequest,
    entries,
    virtualWindow.range.start,
    virtualWindow.range.end,
  ]);

  const updateReadingState = useCallback(
    (entryId: number, update: (state: ReadingState) => ReadingState) => {
      const current =
        readingStateRef.current.get(entryId) ?? defaultReadingState();
      const next = update(current);
      const isDefault =
        !next.collapsed &&
        !next.rawExpanded &&
        next.rawOffset === 0 &&
        next.rawOffsetHistory.length === 0 &&
        next.bodyCursor.pageIndex === 0 &&
        next.bodyCursor.partIndex === 0 &&
        next.bodyCursor.fragmentIndex === 0;
      if (isDefault) readingStateRef.current.delete(entryId);
      else readingStateRef.current.set(entryId, next);
      setReadingRevision((revision) => revision + 1);
    },
    [],
  );

  const toggleCollapse = useCallback(
    (
      lineNumber: number,
      nextCollapsed: boolean,
      body: HTMLElement | null,
      eventId: string,
    ) => {
      if (nextCollapsed) {
        const card = body?.closest(".event-card");
        const panel = card?.closest<HTMLElement>(".session-tab-panel");
        const meta = card?.querySelector(".event-meta");
        const panelRect = panel?.getBoundingClientRect();
        const metaRect = meta?.getBoundingClientRect();
        const panelHeight = panel?.clientHeight || panelRect?.height || 0;
        const metaVisible =
          panelRect &&
          metaRect &&
          metaRect.bottom > panelRect.top &&
          metaRect.top < panelRect.top + panelHeight;
        pendingCenterEntryId.current = metaVisible ? null : eventId;
      } else {
        pendingCenterEntryId.current = null;
      }
      updateReadingState(lineNumber, (current) => ({
        ...current,
        collapsed: nextCollapsed,
        rawExpanded: nextCollapsed ? false : current.rawExpanded,
      }));
    },
    [updateReadingState],
  );

  const setRawExpanded = useCallback(
    (entryId: number, rawExpanded: boolean) => {
      updateReadingState(entryId, (current) => ({ ...current, rawExpanded }));
    },
    [updateReadingState],
  );

  const setRawOffset = useCallback(
    (entryId: number, offset: number, direction: RawOffsetMode = "push") => {
      if (!Number.isSafeInteger(offset) || offset < 0) return;
      updateReadingState(entryId, (current) => {
        const history = [...(current.rawOffsetHistory ?? [])];
        if (direction === "back") history.pop();
        else history.push(current.rawOffset ?? 0);
        return {
          ...current,
          rawOffset: offset,
          rawOffsetHistory: history.slice(-64),
        };
      });
    },
    [updateReadingState],
  );

  const setBodyCursor = useCallback(
    (entryId: number, bodyCursor: BodyCursor) => {
      updateReadingState(entryId, (current) => ({ ...current, bodyCursor }));
    },
    [updateReadingState],
  );

  const navigateLine = useCallback(
    (
      lineNumber: number,
      align: Alignment = "start",
      moveFocus = false,
      action?: NavigationAction,
      actionOperationId?: string,
    ) => {
      if (
        !Number.isSafeInteger(lineNumber) ||
        lineNumber < 1 ||
        lineNumber > totalLines
      )
        return;
      const operationId =
        actionOperationId ?? (action ? createLogId() : undefined);
      const dataSource = source === "sqlite" ? "history" : "jsonl";
      const index = entries.findIndex(
        (entry) => entry.lineNumber === lineNumber,
      );
      if (
        index < 0 &&
        pageEntries.some((entry) => entry.lineNumber === lineNumber)
      ) {
        if (action)
          browserLogger.log(
            "browser_navigation",
            {
              action,
              data_source: dataSource,
              line: lineNumber,
              page: Math.floor((lineNumber! - 1) / pageSize) + 1,
              count: totalLines,
              outcome: "failure",
              operation_id: operationId,
            },
            { operation_id: operationId, tab_id: tabId },
          );
        pendingNavigationRef.current = null;
        pendingFocusRef.current = null;
        setFindStatus(
          `第 ${lineNumber} ${unit}已被类型筛选隐藏，请调整显示类型。`,
        );
        return;
      }
      const requiresPage = index < 0;
      if (action)
        browserLogger.log(
          "browser_navigation",
          {
            action,
            data_source: dataSource,
            line: lineNumber,
            page: Math.floor((lineNumber! - 1) / pageSize) + 1,
            count: totalLines,
            outcome: requiresPage ? "dispatched" : "success",
            operation_id: operationId,
          },
          { operation_id: operationId, tab_id: tabId },
        );
      if (!activeRef.current) {
        pendingNavigationRef.current = {
          lineNumber,
          align,
          moveFocus,
          pageRequested: false,
          operationId,
        };
        if (moveFocus) pendingFocusRef.current = { lineNumber };
        return;
      }
      if (index >= 0) {
        if (moveFocus) {
          pendingFocusRef.current = { lineNumber };
          setFocusRequest((current) => current + 1);
        }
        virtualWindow.scrollToIndex(index, align);
        return;
      }
      pendingNavigationRef.current = {
        lineNumber,
        align,
        moveFocus,
        pageRequested: true,
        operationId,
      };
      if (onNavigateLine) void onNavigateLine(lineNumber, { operationId });
    },
    [
      active,
      entries,
      pageEntries,
      onNavigateLine,
      pageSize,
      source,
      tabId,
      totalLines,
      virtualWindow.scrollToIndex,
      unit,
    ],
  );

  const scrollToEntry = useCallback(
    (event: MouseEvent<HTMLButtonElement>, edge: "first" | "last") => {
      const lineNumber = edge === "first" ? 1 : totalLines;
      navigateLine(
        lineNumber,
        edge === "first" ? "start" : "end",
        true,
        "jump",
      );
    },
    [navigateLine, totalLines],
  );

  async function findNext(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const submittedQuery =
      event?.currentTarget?.querySelector("input")?.value ?? findQuery;
    setFindQuery(submittedQuery);
    const query = submittedQuery;
    if (lastFindQueryRef.current !== query) {
      lastFindQueryRef.current = query;
      findCursorRef.current = -1;
    }
    if (!query) {
      setFindStatus("请输入要查找的文本");
      return;
    }
    if (query.length > 256) {
      setFindStatus("查找文本最多 256 个 UTF-16 代码单元");
      return;
    }
    const request = ++findRequestRef.current;
    const afterLine =
      findCursorRef.current >= 0
        ? findCursorRef.current
        : currentLine > 0
          ? currentLine
          : 0;
    const operationId = createLogId();
    const lineNumber = onSearch
      ? await onSearch(query, afterLine, { operationId })
      : (entries.find((entry) => hasEntryText(entry, query))?.lineNumber ??
        null);
    const dataSource = source === "sqlite" ? "history" : "jsonl";
    browserLogger.log(
      "browser_navigation",
      {
        action: "search",
        data_source: dataSource,
        query_length: query.length,
        result_count: lineNumber == null ? 0 : 1,
        line: Number.isSafeInteger(lineNumber) ? lineNumber : undefined,
        page: Number.isSafeInteger(lineNumber)
          ? Math.floor((lineNumber! - 1) / pageSize) + 1
          : undefined,
        count: totalLines,
        outcome: lineNumber === undefined ? "cancelled" : "success",
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    if (request !== findRequestRef.current || lineNumber === undefined) return;
    if (lineNumber == null) setFindStatus("未找到匹配记录（区分大小写）");
    else {
      findCursorRef.current = lineNumber;
      setFindStatus(`第 ${lineNumber} / ${totalLines} ${unit}（区分大小写）`);
      navigateLine(lineNumber, "center", false, undefined, operationId);
    }
  }

  function jumpToOrdinal(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const submittedOrdinal =
      event?.currentTarget?.querySelector("input")?.value ?? jumpValue;
    setJumpValue(submittedOrdinal);
    const lineNumber = Number(submittedOrdinal);
    if (
      !Number.isInteger(lineNumber) ||
      lineNumber < 1 ||
      lineNumber > totalLines
    ) {
      const operationId = createLogId();
      browserLogger.log(
        "browser_navigation",
        {
          action: "jump",
          data_source: source === "sqlite" ? "history" : "jsonl",
          count: totalLines,
          outcome: "failure",
          operation_id: operationId,
        },
        { operation_id: operationId, tab_id: tabId },
      );
      setFindStatus(
        `请输入 1 到 ${totalLines} 之间的${source === "sqlite" ? "记录序号" : "原始行号"}`,
      );
      return;
    }
    setFindStatus(`第 ${lineNumber} / ${totalLines} ${unit}`);
    navigateLine(lineNumber, "start", false, "jump");
  }

  function onTimelineKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (
      (event.target as HTMLElement).closest<HTMLElement>(
        "input, textarea, select, a, [contenteditable='true']",
      )
    )
      return;
    const card = (event.target as HTMLElement).closest<HTMLElement>(
      ".event-card",
    );
    if (!card) return;
    event.preventDefault();
    const currentLineNumber = Number(card.dataset.lineNumber);
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const currentIndex = entries.findIndex(
      (entry) => entry.lineNumber === currentLineNumber,
    );
    const nextEntry = entries[currentIndex + direction];
    const pageBoundary =
      direction > 0
        ? pageEntries.at(-1)?.lineNumber
        : pageEntries[0]?.lineNumber;
    const nextLine =
      nextEntry?.lineNumber ??
      Math.max(
        1,
        Math.min(totalLines, (pageBoundary ?? currentLineNumber) + direction),
      );
    if (nextLine === currentLineNumber) return;
    navigateLine(nextLine, "center", true, "jump");
  }

  function onTimelineFocus(event: FocusEvent<HTMLDivElement>) {
    const card = (event.target as HTMLElement).closest<HTMLElement>(
      ".event-card",
    );
    if (card)
      focusedEntryRef.current = {
        lineNumber: Number(card.dataset.lineNumber),
        index: Number(card.dataset.entryIndex),
      };
  }

  const start = Math.min(virtualWindow.range.start, entries.length);
  const end = Math.min(virtualWindow.range.end, entries.length);
  const mountedEntries = entries.slice(start, end);
  const toolbarProps: TimelineToolbarProps = {
    totalLines,
    source,
    currentPage,
    totalPages,
    pageSize,
    startLine: rollout?.startLine ?? 1,
    pageLoading,
    searchLoading,
    jumpValue,
    onJumpValueChange: setJumpValue,
    findQuery,
    onFindQueryChange: (event) => {
      setFindQuery(event.target.value);
      setFindStatus("");
      findCursorRef.current = -1;
      findRequestRef.current += 1;
    },
    findStatus,
    onJumpSubmit: jumpToOrdinal,
    onFindSubmit: findNext,
    onNavigateLine: navigateLine,
    filterProps: {
      options: recordTypes,
      hiddenTypes,
      onChange: (nextHiddenTypes) => {
        setHiddenTypes(nextHiddenTypes);
        const visibleCount = pageEntries.filter(
          (entry) =>
            !nextHiddenTypes.has(
              recordFilterType(entry.filterType ?? entry.kind, recordTypes),
            ),
        ).length;
        const operationId = createLogId();
        browserLogger.log(
          "browser_filter",
          {
            data_source: source === "sqlite" ? "history" : "jsonl",
            result_count: visibleCount,
            hidden_count: pageEntries.length - visibleCount,
            operation_id: operationId,
          },
          { operation_id: operationId, tab_id: tabId },
        );
      },
      visibleCount: entries.length,
      totalCount: pageEntries.length,
      note: `筛选应用于每页展示；${source === "sqlite" ? "序号" : "行号"}、分页和原文查找仍按全部记录。`,
    },
  };

  return (
    <>
      <TimelineToolbar {...toolbarProps} />
      {pageLoading && (
        <p className="timeline-load-status" role="status">
          正在读取第 {currentLine || 1} {unit}所在页…
        </p>
      )}
      {!pageLoading && pageEntries.length > 0 && !entries.length && (
        <p className="source-note" role="status">
          当前页的记录已全部隐藏，请调整显示类型或继续翻页。
        </p>
      )}
      <div
        className="timeline virtual-timeline"
        ref={setTimelineRef}
        role="list"
        aria-label={
          source === "sqlite" ? "SQLite 历史对话时间线" : "运行记录时间线"
        }
        aria-setsize={totalLines}
        tabIndex={-1}
        onKeyDown={onTimelineKeyDown}
        onFocusCapture={onTimelineFocus}
      >
        <div
          className="timeline-virtual-spacer"
          role="presentation"
          aria-hidden="true"
          style={{ height: virtualWindow.range.offsetTop }}
        />
        {mountedEntries.map((entry, offset) => {
          const index = start + offset;
          const eventId = entryKeys[index];
          const savedReadingState =
            readingStateRef.current.get(entry.lineNumber) ??
            EMPTY_READING_STATE;
          const readingState =
            readingScopeRef.current === revision
              ? savedReadingState
              : {
                  ...savedReadingState,
                  rawOffset: 0,
                  rawOffsetHistory: EMPTY_RAW_OFFSET_HISTORY,
                };
          const rawOffsetHistory =
            readingState.rawOffsetHistory ?? EMPTY_RAW_OFFSET_HISTORY;
          return (
            <TimelineEventCard
              key={eventId}
              entry={entry}
              entryId={eventId}
              readingKey={entry.lineNumber}
              entryIndex={index}
              lineIndex={entry.lineNumber - 1}
              totalEntries={totalLines}
              sessionId={sessionId}
              tabId={tabId}
              dataSource={source === "sqlite" ? "history" : "jsonl"}
              active={active}
              isLast={entry.lineNumber === totalLines}
              collapsed={readingState.collapsed}
              rawExpanded={readingState.rawExpanded}
              bodyCursor={readingState.bodyCursor}
              rawOffset={readingState.rawOffset}
              rawOffsetHistory={rawOffsetHistory}
              controlsVisible={
                active &&
                (globalThis.IntersectionObserver
                  ? visibleEntryIds.has(eventId)
                  : true)
              }
              registerItem={virtualWindow.registerItem}
              onToggleCollapse={toggleCollapse}
              onRawExpandedChange={setRawExpanded}
              onBodyCursorChange={setBodyCursor}
              onRawOffsetChange={setRawOffset}
              onScrollToEntry={scrollToEntry}
              onRevisionStale={onRevisionStale}
            />
          );
        })}
        <div
          className="timeline-virtual-spacer"
          role="presentation"
          aria-hidden="true"
          style={{ height: virtualWindow.range.offsetBottom }}
        />
      </div>
      <TimelineToolbar {...toolbarProps} />
    </>
  );
}
