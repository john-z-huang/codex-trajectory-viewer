import { useLayoutEffect } from "react";
import type { VirtualState } from "./state.ts";
import { repositionAnchor, type WindowActions } from "./measurement.ts";
import { watchViewport } from "./observer.ts";

export function useMeasuredAnchor(state: VirtualState, actions: WindowActions) {
  const { enabled, pendingMeasurementRef, range } = state;
  const { refreshWindow, preserveAnchorAfterMeasurements } = actions;
  // 占位高度提交 DOM 后再补偿 scrollTop，防止底部位置被旧 scrollHeight 截断。
  useLayoutEffect(() => {
    const pending = pendingMeasurementRef.current;
    pendingMeasurementRef.current = null;
    if (!enabled || !pending) return;
    preserveAnchorAfterMeasurements(pending.anchor);
    refreshWindow();
  }, [enabled, range, preserveAnchorAfterMeasurements, refreshWindow]);
}
export function useItemKeys(state: VirtualState, actions: WindowActions) {
  const {
    itemKeys,
    getScrollElement,
    enabled,
    currentLayout,
    previousKeysRef,
  } = state;
  const { readMetrics, refreshWindow } = actions;
  useLayoutEffect(() => {
    if (previousKeysRef.current === itemKeys) return;
    previousKeysRef.current = itemKeys;
    currentLayout.setItems(itemKeys);
    const scrollTop = repositionAnchor(state, actions, readMetrics().scrollTop);
    refreshWindow(scrollTop);
  }, [enabled, getScrollElement, itemKeys, readMetrics, refreshWindow]);
}
export function useViewportObserver(
  state: VirtualState,
  actions: WindowActions,
) {
  const { enabled, listRef, getScrollElement, itemKeys } = state;
  const { preserveAnchorAfterMeasurements, readMetrics, refreshWindow } =
    actions;
  useLayoutEffect(() => {
    if (!enabled || !listRef.current) return undefined;
    const scrollElement = getScrollElement?.();
    if (!scrollElement) return undefined;
    return watchViewport(state, actions, {
      list: listRef.current,
      scrollElement,
    });
  }, [
    enabled,
    getScrollElement,
    itemKeys,
    preserveAnchorAfterMeasurements,
    readMetrics,
    refreshWindow,
  ]);
}
