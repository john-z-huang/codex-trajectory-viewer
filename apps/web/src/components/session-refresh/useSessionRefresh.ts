import { useEffect } from "react";
import type { SessionTabsState } from "../../types/session.ts";
import { readSessionList } from "./list-request.ts";
import { useRefreshState, type RefreshState } from "./state.ts";
import {
  useOnPanelRequestStart,
  useOnPanelRequestSettled,
  useOnPanelClosed,
} from "./callbacks.ts";
function beginBatch(state: RefreshState, tabs?: SessionTabsState["tabs"]) {
  const id = ++state.batchIdRef.current;
  state.listControllerRef.current?.abort();
  const controller = new AbortController();
  state.listControllerRef.current = controller;
  const pending = new Map(
    tabs?.map((tab) => [tab.id, Symbol("pending detail request")]),
  );
  state.setRefreshBatch({
    id,
    listSettled: false,
    pending,
  });
  if (tabs) state.setRefreshVersion(id);
  state.setError("");
  return { id, controller };
}
async function refresh(
  state: RefreshState,
  tabs?: SessionTabsState["tabs"],
): Promise<void> {
  const request = beginBatch(state, tabs);
  await readSessionList(request.controller.signal, {
    isCurrent: () => request.id === state.batchIdRef.current,
    setSessions: state.setSessions,
    setPinnedProjects: state.setPinnedProjects,
    setError: state.setError,
  });
  if (state.listControllerRef.current === request.controller)
    state.listControllerRef.current = null;
  state.setRefreshBatch((current) =>
    current.id === request.id
      ? {
          ...current,
          listSettled: true,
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
  useEffect(() => {
    if (state.initialLoadStarted.current) return;
    state.initialLoadStarted.current = true;
    void refresh(state, tabs);
  }, []);
  return {
    sessions: state.sessions,
    pinnedProjects: state.pinnedProjects,
    refreshProjects: () => refresh(state),
    listVersion: refreshBatch.id,
    error: state.error,
    refreshVersion: state.refreshVersion,
    loading: !refreshBatch.listSettled || refreshBatch.pending.size > 0,
    refresh: () => refresh(state, tabs),
    onPanelRequestStart,
    onPanelRequestSettled,
    onPanelClosed,
  };
}
