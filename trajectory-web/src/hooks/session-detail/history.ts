import { useCallback } from "react";
import type {
  SessionMetadataDto,
  SessionViewResponses,
} from "../../types/api.ts";
import { property } from "../../lib/json-fields.ts";
import {
  enqueueSessionView,
  SessionViewError,
  STALE_SESSION_RESPONSE,
} from "../../lib/session-view-requests.ts";
import { cancelRequest, isStaleRevision, messageFromError } from "./pages.ts";
import { prepareRequest, requestOptions } from "./requests.ts";
import type { DetailContext } from "./state.ts";
import type { RequestContext } from "./model.ts";

function historyMessage(reason: unknown, fallback: string): string {
  if (isStaleRevision(reason))
    return "SQLite 数据已变化，请点击「刷新」加载新内容。当前已加载内容保持不变。";
  if (
    reason instanceof SessionViewError &&
    Number.isSafeInteger(reason.status) &&
    fallback === "SQLite 历史读取失败"
  )
    return `SQLite 历史读取失败（${reason.status}）`;
  return messageFromError(reason, fallback);
}

function mergeHistory(
  current: SessionMetadataDto,
  value: SessionViewResponses["history"],
): SessionMetadataDto {
  const supplement = value.historyOnly
    ? current.supplement.map(
        (source) =>
          value.supplement.find((next) => next.database === source.database) ??
          source,
      )
    : value.supplement;
  return { ...current, supplement };
}

async function loadHistoryPage(
  state: DetailContext,
  page: number,
  context: RequestContext,
): Promise<void> {
  if (!state.detail || page < 1) return;
  const { request, task } = startLoadHistoryPage(state, page, context);
  try {
    const value = await task.promise;
    if (!request.isCurrent() || value === STALE_SESSION_RESPONSE) return;
    state.setDetail((current) =>
      !request.isCurrent() || !current ? current : mergeHistory(current, value),
    );
    state.setError("");
  } catch (reason) {
    if (request.isCurrent() && property(reason, "name") !== "AbortError")
      state.setError(historyMessage(reason, "SQLite 历史读取失败"));
  } finally {
    if (request.isCurrent()) {
      state.setHistoryLoading(false);
      // React 可能延后执行 updater；由下一次请求或清理使已完成 token 失效。
      state.historyRequestRef.current = { token: request.token };
    }
  }
}

async function searchHistory(
  state: DetailContext,
  input: { query: string; afterIndex: number; context: RequestContext },
) {
  const revision = state.detail?.supplementRevision;
  if (!revision || !validQuery(input.query)) return undefined;
  const { request, task } = startSearchHistory(state, input, revision);
  try {
    const value = await task.promise;
    return request.isCurrent() && value !== STALE_SESSION_RESPONSE
      ? value
      : undefined;
  } catch (reason) {
    if (request.isCurrent() && property(reason, "name") !== "AbortError")
      state.setError(historyMessage(reason, "SQLite 历史查找失败"));
    return undefined;
  } finally {
    if (request.isCurrent()) {
      state.historySearchRequestRef.current = null;
      state.setHistorySearchLoading(false);
    }
  }
}

export function useHistoryRequests(state: DetailContext) {
  const { detail, panelId, sessionId, cancelHistorySearch } = state;
  const load = useCallback(
    (page: number, context: RequestContext = {}) =>
      loadHistoryPage(state, page, context),
    [detail, panelId, sessionId],
  );
  const search = useCallback(
    (query: string, afterIndex = 0, context: RequestContext = {}) =>
      searchHistory(state, { query, afterIndex, context }),
    [cancelHistorySearch, detail?.supplementRevision, panelId, sessionId],
  );
  return { loadHistoryPage: load, searchHistory: search };
}

function startLoadHistoryPage(
  state: DetailContext,
  page: number,
  context: RequestContext,
) {
  cancelRequest(state.historyRequestRef);
  const generation = ++state.historyGenerationRef.current;
  const request = prepareRequest(state, state.historyRequestRef, {
    extraCurrent: () => state.historyGenerationRef.current === generation,
  });
  state.setHistoryLoading(true);
  const task = enqueueSessionView(
    state.sessionId,
    {
      view: "history",
      historyPage: page,
      supplementRevision: state.detail?.supplementRevision,
    },
    requestOptions(state, request, context.operationId),
  );
  state.historyRequestRef.current = { ...request, task };

  return { request, task };
}

function startSearchHistory(
  state: DetailContext,
  input: { query: string; afterIndex: number; context: RequestContext },
  revision: string,
) {
  state.cancelHistorySearch();
  const request = prepareRequest(state, state.historySearchRequestRef);
  const task = enqueueSessionView(
    state.sessionId,
    {
      view: "history-search",
      q: input.query,
      afterIndex: input.afterIndex,
      supplementRevision: revision,
    },
    requestOptions(state, request, input.context.operationId),
  );
  state.historySearchRequestRef.current = { ...request, task };
  state.setHistorySearchLoading(true);
  state.setError("");

  return { request, task };
}

function validQuery(query: unknown): query is string {
  return typeof query === "string" && query.length >= 1 && query.length <= 256;
}
