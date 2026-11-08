import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  createEmptySessionTabs,
  sessionTabsReducer,
} from "../lib/session-tabs.ts";
import { normalizeSessionAgents } from "../lib/session-identity.ts";
import { browserLogger, createLogId } from "../lib/logger.ts";
import { property } from "../lib/json-fields.ts";
import { serverDuration } from "../lib/session-view-requests.ts";
import { SessionSidebar } from "./sidebar/index.ts";
import { SessionWorkspace } from "./workspace/index.ts";
import type { SessionRequestOutcome } from "../hooks/useSessionDetail.ts";
import type { SessionListItem, SessionSummaryDto } from "../types/api.ts";

type ListRequestOutcome = "success" | "failure" | "aborted" | "stale";
interface RefreshBatch {
  id: number;
  operationId: string | null;
  listSettled: boolean;
  pending: Map<string, symbol>;
  detailOutcomes: SessionRequestOutcome[];
  startedAt?: number;
  listOutcome?: ListRequestOutcome | null;
  resultCount?: number;
}

export function SessionViewer() {
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [tabState, dispatchTabs] = useReducer(
    sessionTabsReducer,
    undefined,
    createEmptySessionTabs,
  );
  const [error, setError] = useState<ReactNode>("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [refreshBatch, setRefreshBatch] = useState<RefreshBatch>({
    id: 0,
    operationId: null,
    listSettled: true,
    pending: new Map(),
    detailOutcomes: [],
  });
  const initialLoadStarted = useRef(false);
  const batchIdRef = useRef(0);
  const listControllerRef = useRef<AbortController | null>(null);
  const tabOperationIdsRef = useRef(new Map<string, string>());
  const completedRefreshIdRef = useRef<string | null>(null);
  const loading = !refreshBatch.listSettled || refreshBatch.pending.size > 0;

  useLayoutEffect(() => {
    const mounted = new Set(tabState.tabs.map((tab) => tab.id));
    for (const id of tabOperationIdsRef.current.keys()) {
      if (!mounted.has(id)) tabOperationIdsRef.current.delete(id);
    }
  }, [tabState.tabs]);

  function makeTabId(): string {
    return createLogId();
  }

  function now(): number {
    return globalThis.performance?.now?.() ?? Date.now();
  }

  async function refresh(): Promise<void> {
    const previous = refreshBatch;
    if (
      previous.operationId &&
      completedRefreshIdRef.current !== previous.operationId
    ) {
      completedRefreshIdRef.current = previous.operationId;
      browserLogger.log(
        "browser_refresh",
        {
          action: "cancel",
          outcome: "cancelled",
          duration_ms: Math.max(0, Math.round(now() - previous.startedAt!)),
          result_count: previous.resultCount,
          operation_id: previous.operationId,
        },
        { operation_id: previous.operationId },
      );
    }
    const id = batchIdRef.current + 1;
    batchIdRef.current = id;
    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    const operationId = createLogId();
    const startedAt = now();
    for (const tab of tabState.tabs)
      tabOperationIdsRef.current.set(tab.id, operationId);
    const pending = new Map(
      tabState.tabs.map((tab) => [tab.id, Symbol("pending detail request")]),
    );
    setRefreshBatch({
      id,
      operationId,
      startedAt,
      listSettled: false,
      listOutcome: null,
      resultCount: 0,
      detailOutcomes: [],
      pending,
    });
    setRefreshVersion(id);
    setError("");
    browserLogger.log(
      "browser_refresh",
      { action: "start", outcome: "queued", operation_id: operationId },
      { operation_id: operationId },
    );

    const requestStartedAt = now();
    let responseStatus: number | undefined;
    let responseRequestId: string | undefined;
    let responseServerMs: number | undefined;
    let listOutcome: ListRequestOutcome = "failure";
    let resultCount = 0;
    try {
      const response = await fetch("/api/sessions", {
        cache: "no-store",
        signal: controller.signal,
        headers: { "X-Operation-Id": operationId },
      });
      responseStatus = response.status;
      responseRequestId = response.headers?.get?.("x-request-id") ?? undefined;
      responseServerMs = serverDuration(response);
      if (id !== batchIdRef.current) {
        listOutcome = controller.signal.aborted ? "aborted" : "stale";
        return;
      }
      if (!response.ok)
        throw new Error(`会话列表读取失败（${response.status}）`);
      const payload: unknown = await response.json();
      const items = normalizeSessionAgents<SessionSummaryDto>(payload);
      if (id !== batchIdRef.current) {
        listOutcome = controller.signal.aborted ? "aborted" : "stale";
        return;
      }
      listOutcome = "success";
      resultCount = items.length;
      setSessions(items);
    } catch (reason) {
      listOutcome =
        property(reason, "name") === "AbortError" ? "aborted" : "failure";
      if (
        id === batchIdRef.current &&
        property(reason, "name") !== "AbortError"
      )
        setError(
          (property(reason, "message") || "会话列表读取失败") as ReactNode,
        );
    } finally {
      const networkMs = Math.max(0, Math.round(now() - requestStartedAt));
      browserLogger.log(
        "browser_list_request",
        {
          status: responseStatus,
          duration_ms: networkMs,
          queue_ms: 0,
          network_ms: networkMs,
          server_ms: responseServerMs,
          outcome:
            listOutcome === "success"
              ? "success"
              : listOutcome === "aborted"
                ? "aborted"
                : listOutcome === "stale"
                  ? "stale"
                  : "failure",
          error_code:
            listOutcome === "success"
              ? undefined
              : listOutcome === "aborted"
                ? "aborted"
                : listOutcome === "failure"
                  ? "internal_error"
                  : undefined,
          result_count: listOutcome === "success" ? resultCount : undefined,
          operation_id: operationId,
        },
        { operation_id: operationId, request_id: responseRequestId },
      );
      if (listControllerRef.current === controller)
        listControllerRef.current = null;
      setRefreshBatch((current) =>
        current.id === id
          ? { ...current, listSettled: true, listOutcome, resultCount }
          : current,
      );
    }
  }

  const onPanelRequestStart = useCallback(
    (version: number, panelId: string, requestToken: symbol) => {
      setRefreshBatch((current) => {
        if (
          current.id !== version ||
          current.pending.get(panelId) === requestToken
        )
          return current;
        if (
          current.listSettled &&
          current.pending.size === 0 &&
          !current.pending.has(panelId)
        )
          return current;
        const pending = new Map(current.pending);
        pending.set(panelId, requestToken);
        return { ...current, pending };
      });
    },
    [],
  );

  const onPanelRequestSettled = useCallback(
    (
      version: number,
      panelId: string,
      requestToken: symbol,
      outcome: SessionRequestOutcome = "success",
    ) => {
      setRefreshBatch((current) => {
        if (
          current.id !== version ||
          current.pending.get(panelId) !== requestToken
        )
          return current;
        const pending = new Map(current.pending);
        pending.delete(panelId);
        return {
          ...current,
          pending,
          detailOutcomes: [...current.detailOutcomes, outcome],
        };
      });
    },
    [],
  );

  const onPanelClosed = useCallback((panelId: string) => {
    tabOperationIdsRef.current.delete(panelId);
    setRefreshBatch((current) => {
      if (!current.pending.has(panelId)) return current;
      const pending = new Map(current.pending);
      pending.delete(panelId);
      return {
        ...current,
        pending,
        detailOutcomes: [...current.detailOutcomes, "cancelled" as const],
      };
    });
  }, []);

  useEffect(() => {
    if (
      !refreshBatch.operationId ||
      !refreshBatch.listSettled ||
      refreshBatch.pending.size > 0
    )
      return;
    if (completedRefreshIdRef.current === refreshBatch.operationId) return;
    completedRefreshIdRef.current = refreshBatch.operationId;
    const detailOutcomes = refreshBatch.detailOutcomes ?? [];
    const outcome =
      refreshBatch.listOutcome !== "success"
        ? refreshBatch.listOutcome === "aborted"
          ? "cancelled"
          : "failure"
        : detailOutcomes.includes("failure")
          ? "failure"
          : detailOutcomes.includes("degraded")
            ? "degraded"
            : detailOutcomes.includes("stale")
              ? "stale"
              : "success";
    browserLogger.log(
      "browser_refresh",
      {
        action: outcome === "failure" ? "failure" : "success",
        outcome,
        duration_ms: Math.max(0, Math.round(now() - refreshBatch.startedAt!)),
        result_count: refreshBatch.resultCount,
        operation_id: refreshBatch.operationId,
      },
      { operation_id: refreshBatch.operationId },
    );
  }, [refreshBatch]);

  useEffect(() => {
    if (initialLoadStarted.current) return;
    initialLoadStarted.current = true;
    refresh();
  }, []);

  const activeTab = tabState.tabs.find(
    (tab) => tab.id === tabState.activeTabId,
  );
  const activeSession = sessions.find(
    (session) => session.id === activeTab?.sessionId,
  );

  function openSession(sessionId: string): void {
    const existing = tabState.tabs.find(
      (tab) =>
        tab.sessionId === sessionId && tabOperationIdsRef.current.has(tab.id),
    );
    const tabId = existing?.id ?? makeTabId();
    const operationId = createLogId();
    if (!existing) tabOperationIdsRef.current.set(tabId, operationId);
    browserLogger.log(
      "browser_tab",
      {
        action: existing ? "reactivate" : "open",
        tab_id: tabId,
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    dispatchTabs({ type: "open", id: tabId, sessionId });
  }

  return (
    <main className="app-shell">
      <SessionSidebar
        sessions={sessions}
        activeSessionId={activeTab?.sessionId}
        onOpenSession={openSession}
        onRefresh={() => refresh()}
        loading={loading}
      />
      <SessionWorkspace
        sessions={sessions}
        tabState={tabState}
        dispatchTabs={dispatchTabs}
        activeSession={activeSession}
        activeTabId={activeTab?.id}
        refreshVersion={refreshVersion}
        operationIdForTab={(tabId) => tabOperationIdsRef.current.get(tabId)}
        loading={loading}
        error={error}
        onRefresh={() => refresh()}
        onOpenSession={openSession}
        onRequestStart={onPanelRequestStart}
        onRequestSettled={onPanelRequestSettled}
        onPanelClosed={onPanelClosed}
      />
    </main>
  );
}
