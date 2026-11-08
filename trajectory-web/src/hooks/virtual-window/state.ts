import { useRef, useState } from "react";
import {
  createVirtualLayout,
  calculateVirtualRange,
  DEFAULT_VIRTUAL_ITEM_HEIGHT,
  DEFAULT_VIRTUAL_WINDOW_ITEMS,
  type VirtualLayout,
  type VirtualAnchor,
} from "../../lib/virtual-window.ts";
import type { VirtualWindowOptions, PendingMeasurement } from "./model.ts";
import { DEFAULT_VIEWPORT_HEIGHT } from "./metrics.ts";
export function useVirtualState({
  itemKeys,
  getScrollElement,
  getMetrics,
  enabled = true,
  estimatedHeight = DEFAULT_VIRTUAL_ITEM_HEIGHT,
  overscanPx = 360,
  maxItems = DEFAULT_VIRTUAL_WINDOW_ITEMS,
}: VirtualWindowOptions) {
  const listRef = useRef<HTMLElement | null>(null);
  const layoutRef = useRef<VirtualLayout<string> | null>(null);
  if (!layoutRef.current) {
    layoutRef.current = createVirtualLayout({ itemKeys, estimatedHeight });
  }
  const currentLayout = layoutRef.current;
  const nodesRef = useRef(new Map<string, HTMLElement>());
  const observerRef = useRef<ResizeObserver | null>(null);
  const anchorRef = useRef<VirtualAnchor<string> | null>(null);
  const pendingMeasurementRef = useRef<PendingMeasurement | null>(null);
  const previousKeysRef = useRef(itemKeys);
  const [range, setRange] = useState(() =>
    calculateVirtualRange(currentLayout, {
      scrollTop: 0,
      viewportHeight: DEFAULT_VIEWPORT_HEIGHT,
      overscanPx,
      maxItems,
    }),
  );

  return {
    itemKeys,
    getScrollElement,
    getMetrics,
    enabled,
    estimatedHeight,
    overscanPx,
    maxItems,
    listRef,
    currentLayout,
    nodesRef,
    observerRef,
    anchorRef,
    pendingMeasurementRef,
    previousKeysRef,
    range,
    setRange,
  };
}
export type VirtualState = ReturnType<typeof useVirtualState>;
