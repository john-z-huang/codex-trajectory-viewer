import { useCallback } from "react";
import type {
  RolloutMetadataDto,
  SessionViewResponses,
} from "../../types/api.ts";
import { property } from "../../lib/json-fields.ts";
import {
  enqueueSessionView,
  SessionViewError,
  STALE_SESSION_RESPONSE,
} from "../../lib/session-view-requests.ts";
import {
  boundedLine,
  isStaleRevision,
  messageFromError,
  pageStart,
  pageEnd,
  projectPage,
} from "./pages.ts";
import { prepareRequest, requestOptions, clearRequest } from "./requests.ts";
import type { DetailContext } from "./state.ts";
import type { RequestContext, SessionDetailResult } from "./model.ts";

type LineContext = DetailContext &
  Pick<SessionDetailResult, "recoverStaleRevision">;
interface PageTarget {
  current: RolloutMetadataDto;
  target: number;
  start: number;
}

function applyCachedPage(
  state: LineContext,
  { current, target, start }: PageTarget,
): boolean {
  const cached = state.cache.get(current.revision, start);
  if (!cached) return false;
  const next = {
    ...current,
    startLine: start,
    endLine: pageEnd(start, current.totalLines, current.pageSize),
  };
  state.currentRolloutRef.current = next;
  state.setRollout(next);
  state.setEntries(cached);
  finishPage(state, target);
  return true;
}

function finishPage(state: LineContext, target: number) {
  state.setCurrentLine(target);
  state.anchorLineRef.current = target;
  state.setPageLoading(false);
  state.setError("");
}

function commitPage(
  state: LineContext,
  value: SessionViewResponses["page"],
  input: PageTarget,
) {
  if (
    value?.rollout?.revision !== input.current.revision ||
    !Array.isArray(value?.lines)
  ) {
    throw new SessionViewError(
      409,
      "stale_revision",
      "轨迹版本已变化，请刷新当前窗口。",
    );
  }
  const page = projectPage(state.cache, state.sessionId, value);
  const next = { ...state.currentRolloutRef.current, ...value.rollout };
  state.currentRolloutRef.current = next;
  state.setRollout(next);
  state.setEntries(page.entries);
  finishPage(state, input.target);
}

async function readPage(
  state: LineContext,
  input: PageTarget,
  operationId?: string,
): Promise<boolean> {
  const { request, task } = startPage(state, input, operationId);
  try {
    const value = await task.promise;
    if (!request.isCurrent() || value === STALE_SESSION_RESPONSE) return false;
    commitPage(state, value, input);
    return true;
  } catch (reason) {
    if (!request.isCurrent() || property(reason, "name") === "AbortError")
      return false;
    if (isStaleRevision(reason))
      return state.recoverStaleRevision(input.target, input.current.revision);
    state.setError(messageFromError(reason, "记录页读取失败"));
    state.setPageLoading(false);
    return false;
  } finally {
    clearRequest(state.pageRequestRef, request);
  }
}

async function loadLine(
  state: LineContext,
  line: number,
  context: RequestContext,
): Promise<boolean> {
  const current = state.currentRolloutRef.current;
  if (!current) return false;
  const target = boundedLine(line, current.totalLines ?? 0);
  if (target === 0) {
    state.anchorLineRef.current = 1;
    state.setCurrentLine(0);
    state.setEntries(state.cache.get(current.revision, 0) ?? []);
    state.setPageLoading(false);
    return true;
  }
  const input = {
    current,
    target,
    start: pageStart(target, current.totalLines, current.pageSize),
  };
  state.cancelPage();
  state.cancelSearch();
  if (applyCachedPage(state, input)) return true;
  return readPage(state, input, context.operationId);
}

export function useLineRequest(state: LineContext) {
  const { cancelPage, cancelSearch, panelId, recoverStaleRevision, sessionId } =
    state;
  return useCallback(
    (line: number, context: RequestContext = {}) =>
      loadLine(state, line, context),
    [cancelPage, cancelSearch, panelId, recoverStaleRevision, sessionId],
  );
}

function startPage(
  state: LineContext,
  input: PageTarget,
  operationId?: string,
) {
  const request = prepareRequest(state, state.pageRequestRef);
  state.setPageLoading(true);
  state.setError("");
  const task = enqueueSessionView(
    state.sessionId,
    { view: "page", revision: input.current.revision, line: input.target },
    requestOptions(state, request, operationId),
  );
  state.pageRequestRef.current = { ...request, task };

  return { request, task };
}
