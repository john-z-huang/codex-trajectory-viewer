import { sameRange } from "./metrics.ts";
import { useCallback } from "react";
import {
  calculateVirtualRange,
  type VirtualAnchor,
} from "../../lib/virtual-window.ts";
import type { VirtualMetrics, VirtualScrollAlignment } from "./model.ts";
import type { VirtualState } from "./state.ts";
type ReadMetrics = () => VirtualMetrics;

export function useWindowRefresh(
  state: VirtualState,
  readMetrics: ReadMetrics,
) {
  const { overscanPx, maxItems, currentLayout, anchorRef, setRange } = state;
  const refreshWindow = useCallback(
    (
      scrollTop = readMetrics().scrollTop,
      viewportHeight = readMetrics().viewportHeight,
    ) => {
      const next = calculateVirtualRange(currentLayout, {
        scrollTop,
        viewportHeight,
        overscanPx,
        maxItems,
      });
      setRange((current) => (sameRange(current, next) ? current : next));
      const anchor = currentLayout.anchorAt(scrollTop);
      if (anchor) anchorRef.current = anchor;
    },
    [maxItems, overscanPx, readMetrics],
  );
  return refreshWindow;
}

export function useItemRegistration(state: VirtualState) {
  const { nodesRef, observerRef } = state;
  const registerItem = useCallback((key: string, node: HTMLElement | null) => {
    const previous = nodesRef.current.get(key);
    if (previous === node) return;
    if (previous) observerRef.current?.unobserve(previous);
    if (!node) {
      nodesRef.current.delete(key);
      return;
    }
    nodesRef.current.set(key, node);
    observerRef.current?.observe(node);
  }, []);
  return registerItem;
}

export function useAnchorPreservation(
  state: VirtualState,
  readMetrics: ReadMetrics,
) {
  const { itemKeys, getScrollElement, currentLayout, anchorRef } = state;
  const preserveAnchorAfterMeasurements = useCallback(
    (anchor: VirtualAnchor<string> | null) => {
      if (!anchor) return;
      const layout = currentLayout;
      let index = anchor.index;
      if (layout.count <= index || itemKeys?.[index] !== anchor.key)
        index = layout.indexOfKey(anchor.key);
      if (index < 0) return;
      const nextScrollTop =
        layout.offsetForIndex(index) + anchor.offsetWithinItem;
      const scrollElement = getScrollElement?.();
      const currentScrollTop = readMetrics().scrollTop;
      if (scrollElement && Math.abs(nextScrollTop - currentScrollTop) >= 0.5) {
        scrollElement.scrollTop += nextScrollTop - currentScrollTop;
      }
      anchorRef.current = {
        key: anchor.key,
        index,
        offsetWithinItem: anchor.offsetWithinItem,
      };
    },
    [getScrollElement, itemKeys, readMetrics],
  );
  return preserveAnchorAfterMeasurements;
}

export function useIndexScroll(
  state: VirtualState,
  readMetrics: ReadMetrics,
  refreshWindow: (top?: number, height?: number) => void,
) {
  const { itemKeys, getScrollElement, currentLayout, anchorRef } = state;
  const scrollToIndex = useCallback(
    (rawIndex: number, align: VirtualScrollAlignment = "start") => {
      const layout = currentLayout;
      if (!layout.count) return;
      const index = Math.max(
        0,
        Math.min(layout.count - 1, Math.trunc(rawIndex) || 0),
      );
      const metrics = readMetrics();
      const top = layout.offsetForIndex(index);
      const bottom = layout.offsetForIndex(index + 1);
      let target = top;
      if (align === "center")
        target =
          top - Math.max(0, (metrics.viewportHeight - (bottom - top)) / 2);
      if (align === "end") target = bottom - metrics.viewportHeight;
      const nextTop = Math.max(0, target);
      const scrollElement = getScrollElement?.();
      if (scrollElement) scrollElement.scrollTop += nextTop - metrics.scrollTop;
      anchorRef.current = {
        key: itemKeys[index],
        index,
        offsetWithinItem: Math.max(0, nextTop - top),
      };
      refreshWindow(nextTop, metrics.viewportHeight);
    },
    [getScrollElement, itemKeys, readMetrics, refreshWindow],
  );
  return scrollToIndex;
}

export function useTopScroll(
  state: VirtualState,
  readMetrics: ReadMetrics,
  refreshWindow: (top?: number, height?: number) => void,
) {
  const { getScrollElement, currentLayout, anchorRef } = state;
  const scrollToTop = useCallback(() => {
    const metrics = readMetrics();
    const scrollElement = getScrollElement?.();
    if (scrollElement) scrollElement.scrollTop -= metrics.scrollTop;
    anchorRef.current = currentLayout.anchorAt(0);
    refreshWindow(0, metrics.viewportHeight);
  }, [getScrollElement, readMetrics, refreshWindow]);
  return scrollToTop;
}
