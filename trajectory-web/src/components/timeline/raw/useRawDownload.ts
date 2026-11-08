import { useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent, RefObject } from "react";
import {
  enqueueSessionView,
  STALE_SESSION_RESPONSE,
} from "../../../lib/session-view-requests.ts";
import { browserLogger, createLogId } from "../../../lib/logger.ts";
import type { PendingRequest, RawContentProps } from "../model.ts";
import { cancelPending, requestError } from "../requests.ts";

interface DownloadEvent {
  action: string;
  outcome: string;
  operationId: string;
  offset?: number;
}
interface DownloadRequest extends PendingRequest {
  href: string | null;
  filename: string;
  operationId: string;
}
interface DownloadState {
  ref: RefObject<PendingRequest | null>;
  setChecking: (value: boolean) => void;
  setError: (message: string) => void;
}

function recordDownload(props: RawContentProps, event: DownloadEvent): void {
  browserLogger.log(
    "browser_download",
    {
      action: event.action,
      data_source: props.dataSource ?? "jsonl",
      line: props.entry.lineNumber,
      offset: event.offset ?? 0,
      outcome: event.outcome,
      operation_id: event.operationId,
    },
    { operation_id: event.operationId, tab_id: props.tabId },
  );
}

function dispatchDownload(request: DownloadRequest): void {
  const link = document.createElement("a");
  const url = new URL(
    request.href!,
    globalThis.location?.href ?? document.baseURI,
  );
  url.searchParams.set("operation_id", request.operationId);
  link.href = `${url.pathname}${url.search}`;
  link.download = request.filename;
  document.body.append(link);
  link.click();
  link.remove();
}

function downloadFailure(
  props: RawContentProps,
  state: DownloadState,
  failure: { reason: unknown; current: boolean; operationId: string },
): void {
  const error = requestError(failure.reason);
  if (!failure.current || error.aborted) {
    recordDownload(props, {
      action: "cancel",
      outcome: "cancelled",
      operationId: failure.operationId,
    });
    return;
  }
  recordDownload(props, {
    action: "failure",
    outcome: error.stale ? "stale" : "failure",
    operationId: failure.operationId,
  });
  state.setError(
    error.stale
      ? "轨迹版本已变化，请点击「刷新」后重新下载原文。"
      : error.message || "原文下载检查失败，请重试。",
  );
  if (error.stale)
    void props.onRevisionStale?.(
      props.entry.lineNumber,
      props.entry.originalLocator?.revision,
    );
}

async function checkDownload(
  props: RawContentProps,
  state: DownloadState,
  request: DownloadRequest,
): Promise<void> {
  const isCurrent = () =>
    !request.controller.signal.aborted &&
    state.ref.current?.token === request.token;
  try {
    const value = await request.task.promise;
    if (!isCurrent() || value === STALE_SESSION_RESPONSE) return;
    // 只用有界读取预检，完整响应交给浏览器原生下载。
    dispatchDownload(request);
    recordDownload(props, {
      action: "dispatch",
      outcome: "dispatched",
      operationId: request.operationId,
    });
  } catch (reason) {
    downloadFailure(props, state, {
      reason,
      current: isCurrent(),
      operationId: request.operationId,
    });
  } finally {
    if (isCurrent()) {
      state.ref.current = null;
      state.setChecking(false);
    }
  }
}

function startDownload(
  props: RawContentProps,
  state: DownloadState,
  event: MouseEvent<HTMLAnchorElement>,
): void {
  const operationId = createLogId();
  if (Object.hasOwn(props.entry, "rawValue")) {
    recordDownload(props, {
      action: "local_dispatch",
      outcome: "dispatched",
      operationId,
      offset: props.offset,
    });
    return;
  }
  event.preventDefault();
  if (state.ref.current) return;
  recordDownload(props, {
    action: "precheck",
    outcome: "dispatched",
    operationId,
  });
  const controller = new AbortController();
  const token = Symbol("download check");
  state.setError("");
  state.setChecking(true);
  const task = enqueueDownloadCheck(props, state, {
    controller,
    token,
    operationId,
  });
  state.ref.current = { controller, task, token };
  void checkDownload(props, state, {
    controller,
    task,
    token,
    operationId,
    href: event.currentTarget.getAttribute("href"),
    filename: event.currentTarget.download,
  });
}

function enqueueDownloadCheck(
  props: RawContentProps,
  state: DownloadState,
  request: { controller: AbortController; token: symbol; operationId: string },
) {
  const { controller, token, operationId } = request;
  return enqueueSessionView(
    props.sessionId!,
    {
      view: "raw",
      revision: props.entry.originalLocator!.revision,
      line: props.entry.lineNumber,
      offset: 0,
    },
    {
      signal: controller.signal,
      priority: props.active === false ? 0 : 1,
      isCurrent: () =>
        !controller.signal.aborted && state.ref.current?.token === token,
      operationId,
      tabId: props.tabId,
    },
  );
}

export function useRawDownload(
  props: RawContentProps,
  localBytes: Uint8Array | null,
  setError: (message: string) => void,
) {
  const ref = useRef<PendingRequest | null>(null);
  const [checkingDownload, setChecking] = useState(false);
  useLayoutEffect(() => {
    ref.current?.task.setPriority(props.active === false ? 0 : 1);
  }, [props.active]);
  useLayoutEffect(() => {
    setChecking(false);
    return () => cancelPending(ref);
  }, [
    props.sessionId,
    props.entry.lineNumber,
    props.entry.originalLocator?.revision,
    localBytes,
  ]);
  return {
    checkingDownload,
    downloadOriginal: (event: MouseEvent<HTMLAnchorElement>) =>
      startDownload(props, { ref, setChecking, setError }, event),
  };
}
