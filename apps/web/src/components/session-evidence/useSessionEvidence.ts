import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { initialEvidenceData, type EvidenceData } from "./data.ts";
import { loadEvidenceBatch } from "./loading.ts";
import { resumeEvidence } from "./resume.ts";

export interface EvidenceDataOptions {
  deferred?: boolean;
  lineLimit?: number;
  detail: SessionMetadataDto;
  rollout?: TimelineProps["rollout"];
  active: boolean;
}

interface EvidenceRuntime {
  key: string;
  data: EvidenceData;
  started: boolean;
  controller?: AbortController;
}

function sourceKey(options: EvidenceDataOptions) {
  return JSON.stringify([
    options.detail.id,
    options.detail.threadId ?? options.detail.sessionId,
    options.rollout?.revision,
    options.detail.supplementRevision,
    options.lineLimit,
  ]);
}

function initialData(options: EvidenceDataOptions) {
  const data = initialEvidenceData(options.detail, options.rollout);
  if (options.lineLimit === undefined) return data;
  return {
    ...data,
    totalLines: options.lineLimit,
    rolloutComplete: options.lineLimit === 0,
  };
}
function createRuntime(
  options: EvidenceDataOptions,
  previous?: EvidenceData,
): EvidenceRuntime {
  const initial = initialData(options);
  return {
    key: sourceKey(options),
    data:
      previous && !options.deferred
        ? resumeEvidence(previous, initial, options.rollout)
        : initial,
    started: false,
  };
}

export function useSessionEvidence(options: EvidenceDataOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const runtimeRef = useRef<EvidenceRuntime | null>(null);
  const key = sourceKey(options);
  const snapshot = options.deferred ? undefined : options.detail;
  // 在首次渲染新版本时就接续已校验的数据，避免空树使滚动容器收缩。
  const next = useMemo(
    () => createRuntime(options, runtimeRef.current?.data),
    [key, snapshot],
  );
  const [data, setData] = useState(next.data);
  const loadMore = useCallback(() => {
    const input = optionsRef.current;
    const runtime = runtimeRef.current;
    if (!input.active || !runtime || runtime.controller) return;
    if (runtime.key !== sourceKey(input)) return;
    startBatch(runtime, input, { runtimeRef, optionsRef, setData });
  }, []);
  useEffect(() => {
    const input = optionsRef.current;
    let runtime = runtimeRef.current;
    if (runtime !== next) {
      runtime?.controller?.abort();
      runtime = next;
      runtimeRef.current = runtime;
      setData(runtime.data);
    }
    if (
      input.active &&
      !runtime.started &&
      !input.deferred &&
      !(runtime.data.rolloutComplete && runtime.data.historyComplete)
    )
      loadMore();
    return () => {
      if (!runtime.controller) return;
      runtime.controller.abort();
      runtime.controller = undefined;
      runtime.started = false;
      runtime.data = { ...runtime.data, loading: false };
      setData(runtime.data);
    };
  }, [next, options.active, loadMore]);
  const visibleData = runtimeRef.current === next ? data : next.data;
  return { ...visibleData, loadMore };
}

interface RuntimeAccess {
  runtimeRef: { current: EvidenceRuntime | null };
  optionsRef: { current: EvidenceDataOptions };
  setData(value: EvidenceData): void;
}

function startBatch(
  runtime: EvidenceRuntime,
  input: EvidenceDataOptions,
  access: RuntimeAccess,
) {
  const controller = new AbortController();
  runtime.controller = controller;
  runtime.started = true;
  const isCurrent = () =>
    !controller.signal.aborted &&
    access.runtimeRef.current === runtime &&
    sourceKey(access.optionsRef.current) === runtime.key;
  const update = (transform: (current: EvidenceData) => EvidenceData) => {
    if (!isCurrent()) return;
    runtime.data = transform(runtime.data);
    access.setData(runtime.data);
  };
  update((current) => ({ ...current, loading: true, error: null }));
  void loadEvidenceBatch({
    ...input,
    signal: controller.signal,
    isCurrent,
    current: () => runtime.data,
    update,
  }).finally(() => {
    if (!isCurrent()) return;
    update((current) => ({ ...current, loading: false }));
    runtime.controller = undefined;
  });
}
