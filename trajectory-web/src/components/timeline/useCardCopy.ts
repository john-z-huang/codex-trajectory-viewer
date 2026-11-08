import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TimelineDisplayFields } from "../../types/timeline.ts";
import type { ScheduledRequest } from "../../lib/detail-request-scheduler.ts";
import {
  enqueueSessionView,
  STALE_SESSION_RESPONSE,
} from "../../lib/session-view-requests.ts";
import { parseRolloutText } from "../../lib/rollout.ts";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import {
  contentSummary,
  copyableEntry,
  renderedText,
} from "./content-model.ts";
import { requestError } from "./requests.ts";
import type { TimelineEventCardProps } from "./model.ts";

function useCopyState() {
  const [copyStatus, setCopyStatus] = useState("");
  const [copySourceEntry, setCopySourceEntry] = useState<
    (TimelineDisplayFields & { copyToken: number }) | null
  >(null);
  const copyPending = useRef(false);
  const copyControllerRef = useRef<AbortController | null>(null);
  const copyTaskRef = useRef<ScheduledRequest<unknown> | null>(null);
  const copyOperationIdRef = useRef<string | null>(null);
  const copySequenceRef = useRef(0);
  const copySourceRef = useRef<HTMLDivElement | null>(null);
  return {
    copyStatus,
    setCopyStatus,
    copySourceEntry,
    setCopySourceEntry,
    copyPending,
    copyControllerRef,
    copyTaskRef,
    copyOperationIdRef,
    copySequenceRef,
    copySourceRef,
  };
}
type CopyState = ReturnType<typeof useCopyState>;
interface CopyEvent {
  action: string;
  outcome: string;
  count?: number;
  token?: number;
}
interface CopyRequest {
  controller: AbortController;
  task: ScheduledRequest<string | typeof STALE_SESSION_RESPONSE>;
  token: number;
}

function recordCopy(
  props: TimelineEventCardProps,
  state: CopyState,
  event: CopyEvent,
): void {
  if (
    (event.token ?? state.copySequenceRef.current) !==
    state.copySequenceRef.current
  )
    return;
  const operationId = state.copyOperationIdRef.current;
  if (!operationId) return;
  browserLogger.log(
    "browser_copy",
    {
      action: event.action,
      data_source: props.dataSource ?? "jsonl",
      count: event.count,
      outcome: event.outcome,
      operation_id: operationId,
    },
    { operation_id: operationId, tab_id: props.tabId },
  );
  if (event.action !== "start") state.copyOperationIdRef.current = null;
}

function stopCopy(props: TimelineEventCardProps, state: CopyState): void {
  recordCopy(props, state, { action: "cancel", outcome: "cancelled" });
  state.copySequenceRef.current += 1;
  state.copyControllerRef.current?.abort();
  state.copyTaskRef.current?.cancel();
  state.copyControllerRef.current = null;
  state.copyTaskRef.current = null;
  state.copyPending.current = false;
}

function failCopy(
  props: TimelineEventCardProps,
  state: CopyState,
  failure: { message: string; count?: number },
): void {
  recordCopy(props, state, {
    action: "failure",
    outcome: "failure",
    count: failure.count,
  });
  state.copyPending.current = false;
  state.setCopyStatus(failure.message);
}

async function writeClipboard(text: string): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard;
  if (!clipboard?.writeText) throw new Error("Clipboard API unavailable");
  await clipboard.writeText(text);
}

async function writeCopy(
  props: TimelineEventCardProps,
  state: CopyState,
  input: { text: string; token: number },
): Promise<void> {
  if (state.copySequenceRef.current !== input.token) return;
  const normalized = input.text.replace(/\n{3,}/g, "\n\n").trim();
  if (!normalized) {
    failCopy(props, state, { message: "没有可复制内容", count: 0 });
    return;
  }
  try {
    await writeClipboard(normalized);
    if (state.copySequenceRef.current === input.token) {
      recordCopy(props, state, {
        action: "success",
        outcome: "success",
        count: normalized.length,
      });
      state.setCopyStatus("已复制");
    }
  } catch {
    if (state.copySequenceRef.current === input.token) {
      recordCopy(props, state, { action: "failure", outcome: "failure" });
      state.setCopyStatus("复制失败");
    }
  } finally {
    if (state.copySequenceRef.current === input.token)
      state.copyPending.current = false;
  }
}

function isCurrent(state: CopyState, request: CopyRequest): boolean {
  return (
    !request.controller.signal.aborted &&
    state.copySequenceRef.current === request.token
  );
}

function copyReadFailure(
  props: TimelineEventCardProps,
  state: CopyState,
  failure: { reason: unknown; request: CopyRequest },
): void {
  const error = requestError(failure.reason);
  if (!isCurrent(state, failure.request) || error.aborted) {
    recordCopy(props, state, {
      action: "cancel",
      outcome: "cancelled",
      token: failure.request.token,
    });
    return;
  }
  recordCopy(props, state, {
    action: "failure",
    outcome: error.stale ? "stale" : "failure",
  });
  state.copyPending.current = false;
  state.setCopyStatus(
    error.stale
      ? "轨迹版本已变化，请点击「刷新」后重试复制"
      : error.message || "完整记录读取失败",
  );
  if (error.stale)
    void props.onRevisionStale?.(
      props.entry.lineNumber,
      props.entry.originalLocator?.revision,
    );
}

async function readFullCopy(
  props: TimelineEventCardProps,
  state: CopyState,
  request: CopyRequest,
): Promise<void> {
  try {
    const raw = await request.task.promise;
    if (!isCurrent(state, request) || raw === STALE_SESSION_RESPONSE) return;
    const source = copyableEntry(parseRolloutText(raw)[0]);
    if (source)
      state.setCopySourceEntry({
        ...source,
        lineNumber: props.entry.lineNumber,
        copyToken: request.token,
      });
    else failCopy(props, state, { message: "没有可复制内容", count: 0 });
  } catch (reason) {
    copyReadFailure(props, state, { reason, request });
  } finally {
    if (state.copySequenceRef.current === request.token) {
      state.copyControllerRef.current = null;
      state.copyTaskRef.current = null;
    }
  }
}

function startFullCopy(
  props: TimelineEventCardProps,
  state: CopyState,
  token: number,
): void {
  const controller = new AbortController();
  const task = enqueueSessionView(
    props.sessionId!,
    {
      view: "download",
      revision: props.entry.originalLocator!.revision,
      line: props.entry.lineNumber,
    },
    {
      signal: controller.signal,
      priority: props.active === false ? 0 : 1,
      responseType: "text",
      isCurrent: () =>
        !controller.signal.aborted && state.copySequenceRef.current === token,
      operationId: state.copyOperationIdRef.current ?? undefined,
      tabId: props.tabId,
    },
  );
  state.copyControllerRef.current = controller;
  state.copyTaskRef.current = task;
  state.setCopyStatus("正在读取完整记录…");
  void readFullCopy(props, state, { controller, task, token });
}

function startCopy(props: TimelineEventCardProps, state: CopyState): void {
  if (state.copyPending.current) return;
  state.copyPending.current = true;
  state.setCopyStatus("");
  const token = ++state.copySequenceRef.current;
  state.copyOperationIdRef.current = createLogId();
  recordCopy(props, state, { action: "start", outcome: "dispatched" });
  if (props.entry.kind !== "oversized" && !props.entry.projectionLimited) {
    const source = copyableEntry(props.entry);
    if (source) state.setCopySourceEntry({ ...source, copyToken: token });
    else failCopy(props, state, { message: "没有可复制内容", count: 0 });
    return;
  }
  if (!props.entry.originalLocator?.revision || !props.sessionId) {
    failCopy(props, state, { message: "缺少原文定位信息" });
    return;
  }
  startFullCopy(props, state, token);
}

/** 完整 Markdown 先挂载到隐藏节点，再从真实渲染文本写入剪贴板。 */
export function useCardCopy(props: TimelineEventCardProps) {
  const state = useCopyState();
  const copySummary = useMemo(
    () =>
      state.copySourceEntry ? contentSummary(state.copySourceEntry) : null,
    [state.copySourceEntry],
  );
  useEffect(() => () => stopCopy(props, state), []);
  useLayoutEffect(() => {
    state.copyTaskRef.current?.setPriority(props.active === false ? 0 : 1);
  }, [props.active]);
  useLayoutEffect(() => {
    const source = state.copySourceEntry;
    if (!source) return;
    const text = renderedText(
      state.copySourceRef.current?.querySelector<HTMLElement>(".event-content"),
    );
    state.setCopySourceEntry(null);
    void writeCopy(props, state, { text, token: source.copyToken });
  }, [state.copySourceEntry]);
  return {
    ...state,
    copySummary,
    copyEntryContent: () => startCopy(props, state),
    cancelCopy: () => {
      stopCopy(props, state);
      state.setCopySourceEntry(null);
      state.setCopyStatus("已取消复制");
    },
  };
}
