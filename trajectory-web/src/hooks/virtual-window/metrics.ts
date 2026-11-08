import type { VirtualRange } from "../../lib/virtual-window.ts";
import { useCallback } from "react";
import type { VirtualMetrics } from "./model.ts";
import type { VirtualState } from "./state.ts";
export const DEFAULT_VIEWPORT_HEIGHT = 720;

function finiteViewport(
  value: number | undefined,
  fallback = DEFAULT_VIEWPORT_HEIGHT,
): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

export function sameRange(left: VirtualRange, right: VirtualRange): boolean {
  return (
    left.start === right.start &&
    left.end === right.end &&
    left.offsetTop === right.offsetTop &&
    left.offsetBottom === right.offsetBottom &&
    left.totalHeight === right.totalHeight
  );
}

export function useWindowMetrics(state: VirtualState) {
  const { getScrollElement, getMetrics, listRef } = state;
  const readMetrics = useCallback((): VirtualMetrics => {
    const list = listRef.current;
    const scrollElement = getScrollElement?.();
    if (getMetrics && list && scrollElement) {
      const metrics = getMetrics(list, scrollElement) ?? {};
      return {
        scrollTop: finiteScrollTop(metrics.scrollTop),
        viewportHeight: finiteViewport(metrics.viewportHeight),
      };
    }
    return {
      scrollTop: finiteScrollTop(scrollElement?.scrollTop),
      viewportHeight: finiteViewport(scrollElement?.clientHeight),
    };
  }, [getMetrics, getScrollElement]);
  return readMetrics;
}

function finiteScrollTop(value: unknown): number {
  return Math.max(
    0,
    typeof value === "number" && Number.isFinite(value) ? value : 0,
  );
}
