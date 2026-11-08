import { useEffect, useLayoutEffect } from "react";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import type { SessionTabsState } from "../../types/session.ts";
import { readSessionList } from "./list-request.ts";
import { now, reportRefresh } from "./reports.ts";
import { useRefreshState, type RefreshState } from "./state.ts";
import {
  useOnPanelRequestStart,
  useOnPanelRequestSettled,
  useOnPanelClosed,
} from "./callbacks.ts";
function cancelPrevious(state: RefreshState) {
  const previous = state.refreshBatch;
  if (
    !previous.operationId ||
    state.completedRefreshIdRef.current === previous.operationId
  )
    return;
  state.completedRefreshIdRef.current = previous.operationId;
  reportRefresh(previous, true);
}
function beginBatch(state: RefreshState, tabs: SessionTabsState["tabs"]) {
  const id = ++state.batchIdRef.current;
  state.listControllerRef.current?.abort();
  const controller = new AbortController();
  state.listControllerRef.current = controller;
  const operationId = createLogId();
  const startedAt = now();
  for (const tab of tabs)
    state.tabOperationIdsRef.current.set(tab.id, operationId);
  const pending = new Map(
    tabs.map((tab) => [tab.id, Symbol("pending detail request")]),
  );
  state.setRefreshBatch({
    id,
    operationId,
    startedAt,
    listSettled: false,
    listOutcome: null,
    resultCount: 0,
    detailOutcomes: [],
    pending,
  });
  state.setRefreshVersion(id);
  state.setError("");
  browserLogger.log(
    "browser_refresh",
    { action: "start", outcome: "queued", operation_id: operationId },
    { operation_id: operationId },
  );
  return { id, controller, operationId };
}
async function refresh(
  state: RefreshState,
  tabs: SessionTabsState["tabs"],
): Promise<void> {
  cancelPrevious(state);
  const request = beginBatch(state, tabs);
  const report = await readSessionList(request, {
    isCurrent: () => request.id === state.batchIdRef.current,
    setSessions: state.setSessions,
    setError: state.setError,
  });
  if (state.listControllerRef.current === request.controller)
    state.listControllerRef.current = null;
  state.setRefreshBatch((current) =>
    current.id === request.id
      ? {
          ...current,
          listSettled: true,
          listOutcome: report.outcome,
          resultCount: report.resultCount,
        }
      : current,
  );
}
export function useSessionRefresh(tabs: SessionTabsState["tabs"]) {
  const state = useRefreshState();
  const { refreshBatch } = state;
  const onPanelRequestStart = useOnPanelRequestStart(state);
  const onPanelRequestSettled = useOnPanelRequestSettled(state);
  const onPanelClosed = useOnPanelClosed(state);
  useLayoutEffect(() => {
    const mounted = new Set(tabs.map((tab) => tab.id));
    for (const id of state.tabOperationIdsRef.current.keys()) {
      if (!mounted.has(id)) state.tabOperationIdsRef.current.delete(id);
    }
  }, [tabs]);
  useEffect(() => {
    if (
      !refreshBatch.operationId ||
      !refreshBatch.listSettled ||
      refreshBatch.pending.size > 0
    )
      return;
    if (state.completedRefreshIdRef.current === refreshBatch.operationId)
      return;
    state.completedRefreshIdRef.current = refreshBatch.operationId;
    reportRefresh(refreshBatch);
  }, [refreshBatch]);
  useEffect(() => {
    if (state.initialLoadStarted.current) return;
    state.initialLoadStarted.current = true;
    void refresh(state, tabs);
  }, []);
  return {
    sessions: state.sessions,
    error: state.error,
    refreshVersion: state.refreshVersion,
    loading: !refreshBatch.listSettled || refreshBatch.pending.size > 0,
    tabOperationIdsRef: state.tabOperationIdsRef,
    refresh: () => refresh(state, tabs),
    onPanelRequestStart,
    onPanelRequestSettled,
    onPanelClosed,
  };
}
