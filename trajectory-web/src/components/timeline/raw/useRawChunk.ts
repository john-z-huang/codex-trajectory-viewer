import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  enqueueSessionView,
  STALE_SESSION_RESPONSE,
} from "../../../lib/session-view-requests.ts";
import { createLogId } from "../../../lib/logger.ts";
import type { RolloutRawChunkDto } from "../../../types/api.ts";
import type { PendingRequest, RawContentProps } from "../model.ts";
import { requestError } from "../requests.ts";

export type RawChunk = Omit<RolloutRawChunkDto, "revision" | "lineNumber">;

function localChunk(bytes: Uint8Array, offset: number): RawChunk {
  let start = Math.min(offset, bytes.length);
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start += 1;
  let end = Math.min(start + 64 * 1024, bytes.length);
  while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return {
    offset: start,
    nextOffset: end,
    byteLength: bytes.length,
    done: end === bytes.length,
    raw: new TextDecoder().decode(bytes.subarray(start, end)),
  };
}

export function useLocalRaw(entry: RawContentProps["entry"]) {
  const local = Object.hasOwn(entry, "rawValue");
  const localBytes = useMemo(
    () =>
      local
        ? new TextEncoder().encode(JSON.stringify(entry.rawValue, null, 2))
        : null,
    [local, entry.rawValue],
  );
  const [downloadUrl, setDownloadUrl] = useState("");
  useEffect(() => {
    if (!localBytes || typeof URL.createObjectURL !== "function")
      return undefined;
    const url = URL.createObjectURL(
      new Blob([localBytes], { type: "application/json" }),
    );
    setDownloadUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [localBytes]);
  return { local, localBytes, downloadUrl };
}

function useResourceState(offset: number) {
  const [chunk, setChunk] = useState<RawChunk | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [manualOffset, setManualOffset] = useState(String(offset));
  const requestRef = useRef<PendingRequest | null>(null);
  return {
    chunk,
    setChunk,
    loading,
    setLoading,
    error,
    setError,
    manualOffset,
    setManualOffset,
    requestRef,
  };
}
type ResourceState = ReturnType<typeof useResourceState>;

function rawFailure(
  props: RawContentProps,
  state: ResourceState,
  reason: unknown,
): void {
  const error = requestError(reason);
  if (error.stale) {
    state.setError("轨迹版本已变化，请点击「刷新」后重新打开原文。");
    void props.onRevisionStale?.(
      props.entry.lineNumber,
      props.entry.originalLocator?.revision,
    );
  } else if (error.status === 416)
    state.setError(`${error.message} 可返回原文起点后重试。`);
  else state.setError(error.message || "原文读取失败");
}

function startRawRead(
  props: RawContentProps,
  state: ResourceState,
): () => void {
  const controller = new AbortController();
  const token = Symbol("raw chunk");
  const isCurrent = () =>
    !controller.signal.aborted && state.requestRef.current?.token === token;
  const task = enqueueSessionView(
    props.sessionId!,
    {
      view: "raw",
      revision: props.entry.originalLocator?.revision,
      line: props.entry.lineNumber,
      offset: props.offset,
    },
    {
      signal: controller.signal,
      priority: props.active === false ? 0 : 1,
      isCurrent,
      operationId: props.operationId ?? createLogId(),
      tabId: props.tabId,
    },
  );
  state.requestRef.current = { controller, task, token };
  task.promise
    .then((value) => {
      if (isCurrent() && value !== STALE_SESSION_RESPONSE)
        state.setChunk(value);
    })
    .catch((reason: unknown) => {
      if (isCurrent() && !requestError(reason).aborted)
        rawFailure(props, state, reason);
    })
    .finally(() => {
      if (!isCurrent()) return;
      state.requestRef.current = null;
      state.setLoading(false);
    });
  return () => {
    if (state.requestRef.current?.token === token)
      state.requestRef.current = null;
    controller.abort();
    task.cancel();
  };
}

/** 激活变化只提升排队优先级，不重发请求，也不提前释放迟到 body 的槽位。 */
export function useRawChunk(
  props: RawContentProps,
  localBytes: Uint8Array | null,
) {
  const state = useResourceState(props.offset);
  useEffect(() => {
    state.setManualOffset(String(props.offset));
    state.setChunk(null);
    state.setLoading(true);
    state.setError("");
    if (localBytes) {
      state.setChunk(localChunk(localBytes, props.offset));
      state.setLoading(false);
      return undefined;
    }
    return startRawRead(props, state);
  }, [
    props.entry.lineNumber,
    props.entry.originalLocator?.revision,
    props.offset,
    props.onRevisionStale,
    props.sessionId,
    localBytes,
    props.operationId,
    props.tabId,
  ]);
  useLayoutEffect(() => {
    state.requestRef.current?.task.setPriority(props.active === false ? 0 : 1);
  }, [props.active]);
  return state;
}
