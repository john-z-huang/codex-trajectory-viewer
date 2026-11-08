import { useCallback } from "react";
import { property } from "../../lib/json-fields.ts";
import { createLogId } from "../../lib/logger.ts";
import {
  enqueueSessionView,
  SessionViewError,
  STALE_SESSION_RESPONSE,
} from "../../lib/session-view-requests.ts";
import { isStaleRevision, messageFromError } from "./pages.ts";
import { prepareRequest, requestOptions, clearRequest } from "./requests.ts";
import type { DetailContext } from "./state.ts";
import type { RequestContext, SessionDetailResult } from "./model.ts";

type SearchContext = DetailContext &
  Pick<SessionDetailResult, "recoverStaleRevision">;
interface SearchInput {
  query: string;
  afterLine: number;
  revision: string;
  generation: number;
  operation: number;
  operationId?: string;
}

async function requestSearch(
  state: SearchContext,
  input: SearchInput,
): Promise<number | null | undefined> {
  const request = prepareRequest(state, state.searchRequestRef, {
    generation: input.generation,
    extraCurrent: () => state.searchOperationRef.current === input.operation,
  });
  const task = enqueueSessionView(
    state.sessionId,
    {
      view: "search",
      revision: input.revision,
      q: input.query,
      afterLine: input.afterLine,
    },
    requestOptions(state, request, input.operationId ?? createLogId()),
  );
  state.searchRequestRef.current = { ...request, task };
  try {
    const value = await task.promise;
    if (!request.isCurrent() || value === STALE_SESSION_RESPONSE)
      return undefined;
    if (value?.revision !== input.revision)
      throw new SessionViewError(
        409,
        "stale_revision",
        "轨迹版本已变化，请刷新当前窗口。",
      );
    return value.lineNumber ?? null;
  } finally {
    clearRequest(state.searchRequestRef, request);
  }
}

async function searchWithWrap(state: SearchContext, input: SearchInput) {
  try {
    let line = await requestSearch(state, input);
    if (state.searchOperationRef.current !== input.operation) return undefined;
    if (line === null && input.afterLine > 0) {
      line = await requestSearch(state, { ...input, afterLine: 0 });
      if (state.searchOperationRef.current !== input.operation)
        return undefined;
    }
    return line;
  } catch (reason) {
    if (!isStaleRevision(reason)) throw reason;
    await state.recoverStaleRevision();
    return undefined;
  }
}

function searchFailure(
  state: SearchContext,
  reason: unknown,
  operation: number,
) {
  const cancelled = property(reason, "name") === "AbortError";
  const current = state.searchOperationRef.current === operation;
  if (current && !cancelled)
    state.setError(messageFromError(reason, "轨迹查找失败"));
  return cancelled || !current ? undefined : null;
}

function afterLineIndex(afterLine: number | undefined, total: number): number {
  const line =
    typeof afterLine === "number" && Number.isSafeInteger(afterLine)
      ? afterLine
      : 0;
  return Math.max(0, Math.min(total, line));
}

async function searchNext(
  state: SearchContext,
  input: { query: string; afterLine?: number; context: RequestContext },
): Promise<number | null | undefined> {
  const current = state.currentRolloutRef.current;
  if (!current) return null;
  if (
    typeof input.query !== "string" ||
    input.query.length < 1 ||
    input.query.length > 256
  ) {
    state.setError("查找文本需为 1 到 256 个 UTF-16 代码单元。");
    return null;
  }
  state.cancelSearch();
  const operation = ++state.searchOperationRef.current;
  const request = {
    query: input.query,
    afterLine: afterLineIndex(input.afterLine, current.totalLines),
    revision: current.revision,
    generation: state.generationRef.current,
    operation,
    operationId: input.context.operationId,
  };
  state.setSearchLoading(true);
  state.setError("");
  try {
    return await searchWithWrap(state, request);
  } catch (reason) {
    return searchFailure(state, reason, operation);
  } finally {
    if (state.searchOperationRef.current === operation)
      state.setSearchLoading(false);
  }
}

export function useRolloutSearch(state: SearchContext) {
  const { cancelSearch, recoverStaleRevision, panelId, sessionId } = state;
  return useCallback(
    (query: string, afterLine?: number, context: RequestContext = {}) =>
      searchNext(state, { query, afterLine, context }),
    [cancelSearch, recoverStaleRevision, panelId, sessionId],
  );
}
