import type {
  HistorySearchDto,
  RolloutLineDto,
  RolloutMetadataDto,
  SessionMetadataDto,
  SessionWindowDto,
} from "../types/api.ts";
import type { PagedRolloutEntry } from "../types/timeline.ts";
import type { ScheduledRequest } from "../lib/detail-request-scheduler.ts";
import { property } from "../lib/json-fields.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  createRolloutPageCache,
  type RolloutPageCache,
} from "../lib/rollout-page-cache.ts";
import { projectRolloutLines } from "../lib/rollout.ts";
import {
  enqueueSessionView,
  SessionViewError,
  STALE_SESSION_RESPONSE,
} from "../lib/session-view-requests.ts";
import { createLogId } from "../lib/logger.ts";

export interface RequestContext {
  operationId?: string;
}
export type SessionRequestOutcome =
  "success" | "failure" | "cancelled" | "stale" | "degraded";
export interface UseSessionDetailOptions {
  panelId?: string;
  active?: boolean;
  operationId?: string;
  onRequestStart?: (version: number, panelId: string, token: symbol) => void;
  onRequestSettled?: (
    version: number,
    panelId: string,
    token: symbol,
    outcome: SessionRequestOutcome,
  ) => void;
}
export interface SessionDetailState {
  detail: SessionMetadataDto | null;
  rollout: RolloutMetadataDto | null;
  entries: readonly PagedRolloutEntry[];
  currentLine: number;
  loading: boolean;
  pageLoading: boolean;
  searchLoading: boolean;
  error: string;
  historyLoading: boolean;
  historySearchLoading: boolean;
}
export interface SessionDetailResult extends SessionDetailState {
  loadLine(line: number, context?: RequestContext): Promise<boolean>;
  searchNext(
    query: string,
    afterLine?: number,
    context?: RequestContext,
  ): Promise<number | null | undefined>;
  loadHistoryPage(page: number, context?: RequestContext): Promise<void>;
  searchHistory(
    query: string,
    afterIndex?: number,
    context?: RequestContext,
  ): Promise<HistorySearchDto | undefined>;
  recoverStaleRevision(
    line?: number,
    revision?: string | number,
  ): Promise<boolean>;
  retry(): void;
}
interface RequestToken {
  token: symbol;
  controller?: AbortController;
  task?: Pick<ScheduledRequest<unknown>, "cancel" | "setPriority">;
}
interface WindowRequestOptions {
  notify?: boolean;
  forceClear?: boolean;
  preserveSearch?: boolean;
}
type PageCache = RolloutPageCache<PagedRolloutEntry[]>;

function messageFromError(reason: unknown, fallback: string): string {
  return (property(reason, "message") || fallback) as string;
}

function cancelRequest(ref: RefObject<RequestToken | null>): void {
  const current = ref.current;
  ref.current = null;
  if (!current) return;
  current.controller?.abort();
  current.task?.cancel();
}

function isStaleRevision(error: unknown): boolean {
  return (
    error instanceof SessionViewError &&
    (error.status === 409 || error.code === "stale_revision")
  );
}

function boundedLine(line: number | undefined, totalLines: number): number {
  if (totalLines <= 0) return 0;
  return Math.max(
    1,
    Math.min(
      totalLines,
      typeof line === "number" && Number.isSafeInteger(line) ? line : 1,
    ),
  );
}

function pageStart(line: number, totalLines: number, pageSize: number): number {
  if (totalLines <= 0) return 0;
  const safeLine = boundedLine(line, totalLines);
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 32;
  return Math.floor((safeLine - 1) / size) * size + 1;
}

function pageEnd(start: number, totalLines: number, pageSize: number): number {
  if (totalLines <= 0) return 0;
  return Math.min(totalLines, start + pageSize - 1);
}

function validateWindow(value: unknown): asserts value is SessionWindowDto {
  const rollout = property(value, "rollout");
  if (
    !value ||
    !rollout ||
    !Array.isArray(property(value, "lines")) ||
    typeof property(rollout, "revision") !== "string"
  ) {
    throw new Error("会话窗口响应格式无效");
  }
}

function metadataFromWindow(value: SessionWindowDto): SessionMetadataDto {
  const metadata: SessionMetadataDto = { ...value };
  Reflect.deleteProperty(metadata, "lines");
  Reflect.deleteProperty(metadata, "rollout");
  return metadata;
}

function projectPage(
  cache: PageCache,
  sessionId: string,
  rollout: RolloutMetadataDto,
  lines: RolloutLineDto[],
): { start: number; entries: readonly PagedRolloutEntry[] } {
  const start = Number.isSafeInteger(rollout?.startLine)
    ? rollout.startLine
    : (lines[0]?.lineNumber ?? 0);
  const entries = projectRolloutLines(lines, {
    revision: rollout.revision,
    sessionId,
  });
  if (!cache.set(rollout.revision, start, entries))
    throw new Error("当前记录页超出本地缓存预算");
  const cached = cache.get(rollout.revision, start);
  if (!cached) throw new Error("无法缓存当前记录页");
  return { start, entries: cached };
}

export function useSessionDetail(
  sessionId: string,
  refreshVersion: number,
  {
    panelId = sessionId,
    active = true,
    operationId,
    onRequestStart,
    onRequestSettled,
  }: UseSessionDetailOptions = {},
): SessionDetailResult {
  const [detail, setDetail] = useState<SessionMetadataDto | null>(null);
  const [rollout, setRollout] = useState<RolloutMetadataDto | null>(null);
  const [entries, setEntries] = useState<readonly PagedRolloutEntry[]>([]);
  const [currentLine, setCurrentLine] = useState(1);
  const [loading, setLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(true);
  const [searchLoading, setSearchLoading] = useState(false);
  const [error, setError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearchLoading, setHistorySearchLoading] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);

  const cacheRef = useRef<PageCache | null>(null);
  if (!cacheRef.current)
    cacheRef.current = createRolloutPageCache<PagedRolloutEntry[]>();
  const cache = cacheRef.current;
  const generationRef = useRef(0);
  const activeRef = useRef(active);
  const callbacksRef = useRef({ onRequestStart, onRequestSettled });
  const windowRequestRef = useRef<RequestToken | null>(null);
  const pageRequestRef = useRef<RequestToken | null>(null);
  const searchRequestRef = useRef<RequestToken | null>(null);
  const historyRequestRef = useRef<RequestToken | null>(null);
  const historySearchRequestRef = useRef<RequestToken | null>(null);
  const historyGenerationRef = useRef(0);
  const currentRolloutRef = useRef<RolloutMetadataDto | null>(null);
  const entriesRef = useRef(entries);
  const anchorLineRef = useRef(1);
  const searchOperationRef = useRef(0);

  activeRef.current = active;
  callbacksRef.current = { onRequestStart, onRequestSettled };
  entriesRef.current = entries;
  currentRolloutRef.current = rollout;

  const cancelPage = useCallback(() => cancelRequest(pageRequestRef), []);
  const cancelSearch = useCallback(() => {
    searchOperationRef.current += 1;
    cancelRequest(searchRequestRef);
    setSearchLoading(false);
  }, []);
  const cancelHistorySearch = useCallback(() => {
    cancelRequest(historySearchRequestRef);
    setHistorySearchLoading(false);
  }, []);

  useLayoutEffect(() => {
    for (const ref of [
      windowRequestRef,
      pageRequestRef,
      searchRequestRef,
      historyRequestRef,
      historySearchRequestRef,
    ]) {
      ref.current?.task?.setPriority(active ? 1 : 0);
    }
  }, [active]);

  const applyWindow = useCallback(
    (value: SessionWindowDto, requestedLine: number, forceClear = false) => {
      validateWindow(value);
      const previousRevision = currentRolloutRef.current?.revision ?? null;
      const nextRevision = value.rollout.revision;
      if (
        forceClear ||
        (previousRevision !== null && previousRevision !== nextRevision)
      )
        cache.clear();
      const page = projectPage(cache, sessionId, value.rollout, value.lines);
      currentRolloutRef.current = value.rollout;
      setRollout(value.rollout);
      setDetail(metadataFromWindow(value));
      setEntries(page.entries);
      const anchor = boundedLine(requestedLine, value.rollout.totalLines ?? 0);
      anchorLineRef.current = anchor || 1;
      setCurrentLine(anchor);
      setPageLoading(false);
      setLoading(false);
      setError("");
      return true;
    },
    [sessionId],
  );

  const runWindow = useCallback(
    async (
      line: number,
      generation: number,
      {
        notify = false,
        forceClear = false,
        preserveSearch = false,
      }: WindowRequestOptions = {},
    ): Promise<boolean> => {
      cancelRequest(pageRequestRef);
      if (!preserveSearch) cancelSearch();
      cancelRequest(windowRequestRef);
      const controller = new AbortController();
      const token = Symbol("window request");
      const requestedLine = Math.max(1, Number.isSafeInteger(line) ? line : 1);
      const isCurrent = () =>
        generationRef.current === generation &&
        windowRequestRef.current?.token === token;
      if (notify)
        callbacksRef.current.onRequestStart?.(refreshVersion, panelId, token);
      setPageLoading(true);
      const task = enqueueSessionView(
        sessionId,
        { view: "window", line: requestedLine },
        {
          signal: controller.signal,
          priority: activeRef.current ? 1 : 0,
          isCurrent,
          operationId: operationId ?? createLogId(),
          tabId: panelId,
        },
      );
      windowRequestRef.current = { controller, task, token };
      let requestOutcome: SessionRequestOutcome = "failure";
      try {
        const value = await task.promise;
        if (!isCurrent() || value === STALE_SESSION_RESPONSE) {
          requestOutcome = "stale";
          return false;
        }
        applyWindow(value, requestedLine, forceClear);
        requestOutcome = value?.supplement?.some(
          (source) =>
            source?.available === false || source?.status === "degraded",
        )
          ? "degraded"
          : "success";
        return true;
      } catch (reason) {
        requestOutcome =
          property(reason, "name") === "AbortError"
            ? "cancelled"
            : isStaleRevision(reason)
              ? "stale"
              : "failure";
        if (isCurrent() && property(reason, "name") !== "AbortError") {
          setError(messageFromError(reason, "会话读取失败"));
          setLoading(false);
          setPageLoading(false);
        }
        return false;
      } finally {
        if (windowRequestRef.current?.token === token)
          windowRequestRef.current = null;
        if (notify)
          callbacksRef.current.onRequestSettled?.(
            refreshVersion,
            panelId,
            token,
            requestOutcome,
          );
      }
    },
    [
      applyWindow,
      cancelSearch,
      operationId,
      panelId,
      refreshVersion,
      sessionId,
    ],
  );

  const recoverStaleRevision: SessionDetailResult["recoverStaleRevision"] =
    useCallback(async (): Promise<boolean> => {
      cancelPage();
      cancelSearch();
      setPageLoading(false);
      setError(
        "会话文件已变化，请点击「刷新」加载新内容。当前已加载内容保持不变。",
      );
      return false;
    }, [cancelPage, cancelSearch]);

  const loadLine = useCallback(
    async (
      line: number,
      { operationId: actionOperationId }: RequestContext = {},
    ): Promise<boolean> => {
      const current = currentRolloutRef.current;
      if (!current) return false;
      const target = boundedLine(line, current.totalLines ?? 0);
      if (target === 0) {
        anchorLineRef.current = 1;
        setCurrentLine(0);
        setEntries(cache.get(current.revision, 0) ?? []);
        setPageLoading(false);
        return true;
      }

      const start = pageStart(target, current.totalLines, current.pageSize);
      cancelPage();
      cancelSearch();
      const cached = cache.get(current.revision, start);
      if (cached) {
        const nextRollout = {
          ...current,
          startLine: start,
          endLine: pageEnd(start, current.totalLines, current.pageSize),
        };
        currentRolloutRef.current = nextRollout;
        setRollout(nextRollout);
        setEntries(cached);
        setCurrentLine(target);
        anchorLineRef.current = target;
        setPageLoading(false);
        setError("");
        return true;
      }

      const generation = generationRef.current;
      const token = Symbol("page request");
      const controller = new AbortController();
      const isCurrent = () =>
        generationRef.current === generation &&
        pageRequestRef.current?.token === token;
      setPageLoading(true);
      setError("");
      const task = enqueueSessionView(
        sessionId,
        { view: "page", revision: current.revision, line: target },
        {
          signal: controller.signal,
          priority: activeRef.current ? 1 : 0,
          isCurrent,
          operationId: actionOperationId ?? createLogId(),
          tabId: panelId,
        },
      );
      pageRequestRef.current = { controller, task, token };
      try {
        const value = await task.promise;
        if (!isCurrent() || value === STALE_SESSION_RESPONSE) return false;
        if (
          value?.rollout?.revision !== current.revision ||
          !Array.isArray(value?.lines)
        ) {
          throw new SessionViewError(
            409,
            "stale_revision",
            "轨迹版本已变化，请刷新当前窗口。",
          );
        }
        const page = projectPage(cache, sessionId, value.rollout, value.lines);
        const nextRollout = { ...currentRolloutRef.current, ...value.rollout };
        currentRolloutRef.current = nextRollout;
        setRollout(nextRollout);
        setEntries(page.entries);
        setCurrentLine(target);
        anchorLineRef.current = target;
        setPageLoading(false);
        setError("");
        return true;
      } catch (reason) {
        if (!isCurrent() || property(reason, "name") === "AbortError")
          return false;
        if (isStaleRevision(reason)) {
          const recovered = await recoverStaleRevision(
            target,
            current.revision,
          );
          return recovered;
        }
        setError(messageFromError(reason, "记录页读取失败"));
        setPageLoading(false);
        return false;
      } finally {
        if (pageRequestRef.current?.token === token)
          pageRequestRef.current = null;
      }
    },
    [cancelPage, cancelSearch, panelId, recoverStaleRevision, sessionId],
  );

  const requestSearch = useCallback(
    async (
      query: string,
      afterLine: number,
      revision: string,
      generation: number,
      operation: number,
      actionOperationId: string,
    ): Promise<number | null | undefined> => {
      const controller = new AbortController();
      const token = Symbol("search request");
      const isCurrent = () =>
        generationRef.current === generation &&
        searchOperationRef.current === operation &&
        searchRequestRef.current?.token === token;
      const task = enqueueSessionView(
        sessionId,
        { view: "search", revision, q: query, afterLine },
        {
          signal: controller.signal,
          priority: activeRef.current ? 1 : 0,
          isCurrent,
          operationId: actionOperationId,
          tabId: panelId,
        },
      );
      searchRequestRef.current = { controller, task, token };
      try {
        const value = await task.promise;
        if (!isCurrent() || value === STALE_SESSION_RESPONSE) return undefined;
        if (value?.revision !== revision)
          throw new SessionViewError(
            409,
            "stale_revision",
            "轨迹版本已变化，请刷新当前窗口。",
          );
        return value.lineNumber ?? null;
      } finally {
        if (searchRequestRef.current?.token === token)
          searchRequestRef.current = null;
      }
    },
    [panelId, sessionId],
  );

  const searchNext = useCallback(
    async (
      query: string,
      afterLine: number | undefined,
      { operationId: actionOperationId }: RequestContext = {},
    ): Promise<number | null | undefined> => {
      const current = currentRolloutRef.current;
      if (!current) return null;
      if (typeof query !== "string" || query.length < 1 || query.length > 256) {
        setError("查找文本需为 1 到 256 个 UTF-16 代码单元。");
        return null;
      }
      cancelSearch();
      const generation = generationRef.current;
      const operation = searchOperationRef.current + 1;
      searchOperationRef.current = operation;
      const startAfter = Math.max(
        0,
        Math.min(
          current.totalLines,
          typeof afterLine === "number" && Number.isSafeInteger(afterLine)
            ? afterLine
            : 0,
        ),
      );
      setSearchLoading(true);
      setError("");
      try {
        let lineNumber: number | null | undefined;
        try {
          lineNumber = await requestSearch(
            query,
            startAfter,
            current.revision,
            generation,
            operation,
            actionOperationId ?? createLogId(),
          );
          if (searchOperationRef.current !== operation) return undefined;
          if (lineNumber === null && startAfter > 0) {
            lineNumber = await requestSearch(
              query,
              0,
              current.revision,
              generation,
              operation,
              actionOperationId ?? createLogId(),
            );
            if (searchOperationRef.current !== operation) return undefined;
          }
        } catch (reason) {
          if (!isStaleRevision(reason)) throw reason;
          await recoverStaleRevision();
          return undefined;
        }
        return lineNumber;
      } catch (reason) {
        if (
          searchOperationRef.current === operation &&
          property(reason, "name") !== "AbortError"
        ) {
          setError(messageFromError(reason, "轨迹查找失败"));
        }
        return property(reason, "name") === "AbortError" ||
          searchOperationRef.current !== operation
          ? undefined
          : null;
      } finally {
        if (searchOperationRef.current === operation) setSearchLoading(false);
      }
    },
    [cancelSearch, recoverStaleRevision, requestSearch],
  );

  const loadHistoryPage = useCallback(
    async (
      page: number,
      { operationId: actionOperationId }: RequestContext = {},
    ): Promise<void> => {
      if (!detail || page < 1) return;
      cancelRequest(historyRequestRef);
      const controller = new AbortController();
      const generation = generationRef.current;
      const request = historyGenerationRef.current + 1;
      historyGenerationRef.current = request;
      const token = Symbol("history request");
      const isCurrent = () =>
        generationRef.current === generation &&
        historyGenerationRef.current === request &&
        historyRequestRef.current?.token === token;
      setHistoryLoading(true);
      const task = enqueueSessionView(
        sessionId,
        {
          view: "history",
          historyPage: page,
          supplementRevision: detail.supplementRevision,
        },
        {
          signal: controller.signal,
          priority: activeRef.current ? 1 : 0,
          isCurrent,
          operationId: actionOperationId ?? createLogId(),
          tabId: panelId,
        },
      );
      historyRequestRef.current = { controller, task, token };
      try {
        const value = await task.promise;
        if (!isCurrent() || value === STALE_SESSION_RESPONSE) return;
        setDetail((current) => {
          if (!isCurrent() || !current) return current;
          const supplement = value.historyOnly
            ? current.supplement.map(
                (source) =>
                  value.supplement.find(
                    (next) => next.database === source.database,
                  ) ?? source,
              )
            : value.supplement;
          return { ...current, supplement };
        });
        setError("");
      } catch (reason) {
        if (isCurrent() && property(reason, "name") !== "AbortError") {
          const message = isStaleRevision(reason)
            ? "SQLite 数据已变化，请点击「刷新」加载新内容。当前已加载内容保持不变。"
            : reason instanceof SessionViewError &&
                Number.isSafeInteger(reason.status)
              ? `SQLite 历史读取失败（${reason.status}）`
              : messageFromError(reason, "SQLite 历史读取失败");
          setError(message);
        }
      } finally {
        if (isCurrent()) {
          setHistoryLoading(false);
          // React 可能在 finally 之后才执行详情 updater；保留已完成的 token，
          // 由下次请求或清理使其失效，避免把当前成功响应误判为迟到响应。
          historyRequestRef.current = { token };
        }
      }
    },
    [detail, panelId, sessionId],
  );

  const searchHistory = useCallback(
    async (
      query: string,
      afterIndex = 0,
      { operationId: actionOperationId }: RequestContext = {},
    ): Promise<HistorySearchDto | undefined> => {
      if (!detail?.supplementRevision) return undefined;
      if (typeof query !== "string" || query.length < 1 || query.length > 256)
        return undefined;
      cancelHistorySearch();
      const controller = new AbortController();
      const generation = generationRef.current;
      const token = Symbol("history search");
      const isCurrent = () =>
        generationRef.current === generation &&
        historySearchRequestRef.current?.token === token;
      const task = enqueueSessionView(
        sessionId,
        {
          view: "history-search",
          q: query,
          afterIndex,
          supplementRevision: detail.supplementRevision,
        },
        {
          signal: controller.signal,
          priority: activeRef.current ? 1 : 0,
          isCurrent,
          operationId: actionOperationId ?? createLogId(),
          tabId: panelId,
        },
      );
      historySearchRequestRef.current = { controller, task, token };
      setHistorySearchLoading(true);
      setError("");
      try {
        const value = await task.promise;
        return isCurrent() && value !== STALE_SESSION_RESPONSE
          ? value
          : undefined;
      } catch (reason) {
        if (isCurrent() && property(reason, "name") !== "AbortError") {
          setError(
            isStaleRevision(reason)
              ? "SQLite 数据已变化，请点击「刷新」加载新内容。当前已加载内容保持不变。"
              : messageFromError(reason, "SQLite 历史查找失败"),
          );
        }
        return undefined;
      } finally {
        if (isCurrent()) {
          historySearchRequestRef.current = null;
          setHistorySearchLoading(false);
        }
      }
    },
    [cancelHistorySearch, detail?.supplementRevision, panelId, sessionId],
  );

  const retry = useCallback(() => setRetryVersion((value) => value + 1), []);

  useEffect(() => {
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    cancelRequest(windowRequestRef);
    cancelPage();
    cancelSearch();
    cancelRequest(historyRequestRef);
    cancelHistorySearch();
    historyGenerationRef.current += 1;
    cache.clear();

    setLoading(true);
    setPageLoading(true);
    setError("");
    setHistoryLoading(false);
    const anchor = Math.max(1, anchorLineRef.current);
    void runWindow(anchor, generation, { notify: true, forceClear: true });

    return () => {
      if (generationRef.current === generation) generationRef.current += 1;
      cancelRequest(windowRequestRef);
      cancelPage();
      cancelSearch();
      cancelRequest(historyRequestRef);
      cancelHistorySearch();
      historyGenerationRef.current += 1;
      cache.clear();
    };
  }, [
    cancelPage,
    cancelSearch,
    cancelHistorySearch,
    panelId,
    refreshVersion,
    retryVersion,
    runWindow,
    sessionId,
  ]);

  return {
    detail,
    rollout,
    entries,
    currentLine,
    loading,
    pageLoading,
    searchLoading,
    error,
    historyLoading,
    historySearchLoading,
    loadLine,
    searchNext,
    loadHistoryPage,
    searchHistory,
    recoverStaleRevision,
    retry,
  };
}
