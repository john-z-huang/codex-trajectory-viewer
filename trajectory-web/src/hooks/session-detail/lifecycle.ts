import { useCallback, useEffect, useLayoutEffect } from "react";
import { cancelRequest } from "./pages.ts";
import type { DetailState, DetailContext } from "./state.ts";
import type { WindowRequestOptions } from "./model.ts";

export function useCancellations(state: DetailState) {
  const cancelPage = useCallback(() => cancelRequest(state.pageRequestRef), []);
  const cancelSearch = useCallback(() => {
    state.searchOperationRef.current += 1;
    cancelRequest(state.searchRequestRef);
    state.setSearchLoading(false);
  }, []);
  const cancelHistorySearch = useCallback(() => {
    cancelRequest(state.historySearchRequestRef);
    state.setHistorySearchLoading(false);
  }, []);
  return { cancelPage, cancelSearch, cancelHistorySearch };
}

function cancelGeneration(state: DetailContext) {
  cancelRequest(state.windowRequestRef);
  state.cancelPage();
  state.cancelSearch();
  cancelRequest(state.historyRequestRef);
  state.cancelHistorySearch();
  state.historyGenerationRef.current += 1;
  state.cache.clear();
}

export function useDetailLifecycle(
  state: DetailContext,
  runWindow: (
    line: number,
    generation: number,
    options?: WindowRequestOptions,
  ) => Promise<boolean>,
) {
  const {
    cancelPage,
    cancelSearch,
    cancelHistorySearch,
    panelId,
    refreshVersion,
    retryVersion,
    sessionId,
  } = state;
  useDetailPriority(state);
  useEffect(() => {
    const generation = state.generationRef.current + 1;
    state.generationRef.current = generation;
    cancelGeneration(state);
    state.setLoading(true);
    state.setPageLoading(true);
    state.setError("");
    state.setHistoryLoading(false);
    void runWindow(Math.max(1, state.anchorLineRef.current), generation, {
      notify: true,
      forceClear: true,
    });
    return () => {
      if (state.generationRef.current === generation)
        state.generationRef.current += 1;
      cancelGeneration(state);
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
}

function useDetailPriority(state: DetailContext) {
  const { active } = state;
  useLayoutEffect(() => {
    for (const ref of [
      state.windowRequestRef,
      state.pageRequestRef,
      state.searchRequestRef,
      state.historyRequestRef,
      state.historySearchRequestRef,
    ]) {
      ref.current?.task?.setPriority(active ? 1 : 0);
    }
  }, [active]);
}
