import { useCallback, useEffect, useRef, useState } from "react";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { initialUnifiedData, type UnifiedData } from "./data.ts";
import { loadUnifiedBatch } from "./loading.ts";

export interface UnifiedDataOptions {
  detail: SessionMetadataDto;
  rollout?: TimelineProps["rollout"];
  active: boolean;
  tabId?: string;
}

interface UnifiedRuntime {
  key: string;
  data: UnifiedData;
  started: boolean;
  controller?: AbortController;
}

function sourceKey(options: UnifiedDataOptions) {
  return JSON.stringify([
    options.detail.id,
    options.rollout?.revision,
    options.detail.supplementRevision,
  ]);
}

function createRuntime(options: UnifiedDataOptions): UnifiedRuntime {
  return {
    key: sourceKey(options),
    data: initialUnifiedData(options.detail, options.rollout),
    started: false,
  };
}

export function useUnifiedData(options: UnifiedDataOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const runtimeRef = useRef<UnifiedRuntime | null>(null);
  const [data, setData] = useState(() =>
    initialUnifiedData(options.detail, options.rollout),
  );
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
    if (input.active && !runtime.started) loadMore();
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
    runtimeRef.current?.key === key
      ? data
      : initialUnifiedData(options.detail, options.rollout);
  return { ...visibleData, loadMore };
}

interface RuntimeAccess {
  runtimeRef: { current: UnifiedRuntime | null };
  optionsRef: { current: UnifiedDataOptions };
  setData(value: UnifiedData): void;
}

function startBatch(
  runtime: UnifiedRuntime,
  input: UnifiedDataOptions,
  access: RuntimeAccess,
) {
  const controller = new AbortController();
  runtime.controller = controller;
  runtime.started = true;
  const isCurrent = () =>
    !controller.signal.aborted &&
    access.runtimeRef.current === runtime &&
    sourceKey(access.optionsRef.current) === runtime.key;
  const update = (transform: (current: UnifiedData) => UnifiedData) => {
    if (!isCurrent()) return;
    runtime.data = transform(runtime.data);
    access.setData(runtime.data);
  };
  update((current) => ({ ...current, loading: true, error: null }));
  void loadUnifiedBatch({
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
