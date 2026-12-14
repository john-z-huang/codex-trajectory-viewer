import { useCallback } from "react";
import type { SessionWindowDto } from "../../types/api.ts";
import {
  enqueueSessionView,
  STALE_SESSION_RESPONSE,
} from "../../lib/session-view-requests.ts";
import { property } from "../../lib/json-fields.ts";
import type { SessionRequestOutcome, WindowRequestOptions } from "./model.ts";
import type { DetailContext } from "./state.ts";
import {
  boundedLine,
  cancelRequest,
  metadataFromWindow,
  projectPage,
  validateWindow,
  messageFromError,
} from "./pages.ts";
import {
  prepareRequest,
  requestOptions,
  requestOutcome,
  clearRequest,
} from "./requests.ts";

function applyWindow(
  state: DetailContext,
  value: SessionWindowDto,
  input: { line: number; forceClear: boolean },
) {
  validateWindow(value);
  const previousRevision = state.currentRolloutRef.current?.revision ?? null;
  if (
    input.forceClear ||
    (previousRevision !== null && previousRevision !== value.rollout.revision)
  )
    state.cache.clear();
  const page = projectPage(state.cache, state.sessionId, value);
  state.currentRolloutRef.current = value.rollout;
  state.setRollout(value.rollout);
  state.setDetail(metadataFromWindow(value));
  state.setEntries(page.entries);
  applyWindowAnchor(state, value, input.line);
}

function applyWindowAnchor(
  state: DetailContext,
  value: SessionWindowDto,
  line: number,
) {
  const anchor = boundedLine(line, value.rollout.totalLines ?? 0);
  state.anchorLineRef.current = anchor || 1;
  state.setCurrentLine(anchor);
  state.setPageLoading(false);
  state.setLoading(false);
  state.setError("");
}

function startWindow(
  state: DetailContext,
  input: {
    line: number;
    generation: number;
    notify: boolean;
    preserveSearch: boolean;
  },
) {
  cancelRequest(state.pageRequestRef);
  if (!input.preserveSearch) state.cancelSearch();
  cancelRequest(state.windowRequestRef);
  const request = prepareRequest(state, state.windowRequestRef, {
    generation: input.generation,
  });
  if (input.notify)
    state.callbacksRef.current.onRequestStart?.(
      state.refreshVersion,
      state.panelId,
      request.token,
    );
  state.setPageLoading(true);
  const task = enqueueSessionView(
    state.sessionId,
    {
      view: "window",
      line: input.line,
      previousRevision: state.currentRolloutRef.current?.revision,
    },
    requestOptions(state, request),
  );
  state.windowRequestRef.current = { ...request, task };
  return { ...request, task };
}

function windowFailure(
  state: DetailContext,
  reason: unknown,
  isCurrent: () => boolean,
) {
  if (!isCurrent() || property(reason, "name") === "AbortError") return;
  state.setError(messageFromError(reason, "会话读取失败"));
  state.setLoading(false);
  state.setPageLoading(false);
}

async function runWindow(
  state: DetailContext,
  input: { line: number; generation: number; options?: WindowRequestOptions },
): Promise<boolean> {
  const {
    notify = false,
    forceClear = false,
    preserveSearch = false,
  } = input.options ?? {};
  const line = Math.max(1, Number.isSafeInteger(input.line) ? input.line : 1);
  const request = startWindow(state, {
    line,
    generation: input.generation,
    notify,
    preserveSearch,
  });
  let outcome: SessionRequestOutcome = "failure";
  try {
    const result = await readWindowResult(state, request, { line, forceClear });
    outcome = result.outcome;
    return result.applied;
  } catch (reason) {
    outcome = requestOutcome(reason);
    windowFailure(state, reason, request.isCurrent);
    return false;
  } finally {
    clearRequest(state.windowRequestRef, request);
    if (notify)
      state.callbacksRef.current.onRequestSettled?.(
        state.refreshVersion,
        state.panelId,
        request.token,
        outcome,
      );
  }
}

export function useWindowRequests(state: DetailContext) {
  const { cancelPage, cancelSearch, panelId, refreshVersion, sessionId } =
    state;
  const loadWindow = useCallback(
    (line: number, generation: number, options?: WindowRequestOptions) =>
      runWindow(state, { line, generation, options }),
    [cancelSearch, panelId, refreshVersion, sessionId],
  );
  const recoverStaleRevision = useCallback(async () => {
    cancelPage();
    cancelSearch();
    state.setPageLoading(false);
    state.setError(
      "会话文件已变化，请点击「刷新」加载新内容。当前已加载内容保持不变。",
    );
    return false;
  }, [cancelPage, cancelSearch]);
  return { runWindow: loadWindow, recoverStaleRevision };
}

async function readWindowResult(
  state: DetailContext,
  request: ReturnType<typeof startWindow>,
  input: { line: number; forceClear: boolean },
) {
  const value = await request.task.promise;
  if (!request.isCurrent() || value === STALE_SESSION_RESPONSE) {
    return { outcome: "stale", applied: false } as const;
  }
  applyWindow(state, value, input);
  const outcome: SessionRequestOutcome = value?.supplement?.some(
    (source) => source?.available === false || source?.status === "degraded",
  )
    ? "degraded"
    : "success";
  return { outcome, applied: true };
}
