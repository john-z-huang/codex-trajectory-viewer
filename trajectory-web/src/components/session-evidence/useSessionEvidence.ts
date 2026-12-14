import { useCallback, useEffect, useRef, useState } from "react";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { initialEvidenceData, type EvidenceData } from "./data.ts";
import { loadEvidenceBatch } from "./loading.ts";

export interface EvidenceDataOptions {
  deferred?: boolean;
  lineLimit?: number;
  detail: SessionMetadataDto;
  rollout?: TimelineProps["rollout"];
  active: boolean;
  tabId?: string;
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
function createRuntime(options: EvidenceDataOptions): EvidenceRuntime {
  return {
    key: sourceKey(options),
    data: initialData(options),
    started: false,
  };
}

export function useSessionEvidence(options: EvidenceDataOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const runtimeRef = useRef<EvidenceRuntime | null>(null);
  const [data, setData] = useState(() => initialData(options));
  const key = sourceKey(options);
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
    if (!runtime || runtime.key !== key) {
      runtime?.controller?.abort();
      runtime = createRuntime(input);
      runtimeRef.current = runtime;
      setData(runtime.data);
    }
    if (input.active && !runtime.started && !input.deferred) loadMore();
    return () => {
      if (!runtime.controller) return;
      runtime.controller.abort();
      runtime.controller = undefined;
      runtime.started = false;
      runtime.data = { ...runtime.data, loading: false };
      setData(runtime.data);
    };
  }, [key, options.active, loadMore]);
  // effect 重置前也不能将旧记录交给携带新 revision 的原文读取子树。
  const visibleData =
    runtimeRef.current?.key === key ? data : initialData(options);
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
