/** 组合轨迹、历史与请求生命周期，保留详情 Hook 的公共契约。 */
import { useCallback } from "react";
import { useDetailState } from "./session-detail/state.ts";
import {
  useCancellations,
  useDetailLifecycle,
} from "./session-detail/lifecycle.ts";
import { useWindowRequests } from "./session-detail/window.ts";
import { useLineRequest } from "./session-detail/line.ts";
import { useRolloutSearch } from "./session-detail/search.ts";
import { useHistoryRequests } from "./session-detail/history.ts";
import type {
  UseSessionDetailOptions,
  SessionDetailResult,
} from "./session-detail/model.ts";
export type {
  RequestContext,
  SessionRequestOutcome,
  UseSessionDetailOptions,
  SessionDetailState,
  SessionDetailResult,
} from "./session-detail/model.ts";

export function useSessionDetail(
  sessionId: string,
  refreshVersion: number,
  options: UseSessionDetailOptions = {},
): SessionDetailResult {
  const state = useDetailState(sessionId, refreshVersion, options);
  const cancellations = useCancellations(state);
  const context = { ...state, ...cancellations };
  const window = useWindowRequests(context);
  const requests = { ...context, ...window };
  const loadLine = useLineRequest(requests);
  const searchNext = useRolloutSearch(requests);
  const history = useHistoryRequests(context);
  const retry = useCallback(
    () => state.setRetryVersion((value) => value + 1),
    [],
  );
  useDetailLifecycle(context, window.runWindow);
  return {
    detail: state.detail,
    rollout: state.rollout,
    entries: state.entries,
    currentLine: state.currentLine,
    loading: state.loading,
    pageLoading: state.pageLoading,
    searchLoading: state.searchLoading,
    error: state.error,
    historyLoading: state.historyLoading,
    historySearchLoading: state.historySearchLoading,
    loadLine,
    searchNext,
    ...history,
    recoverStaleRevision: window.recoverStaleRevision,
    retry,
  };
}
