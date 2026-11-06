import type { VirtualAnchor, VirtualLayout, VirtualRange } from "../lib/virtual-window.ts";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  calculateVirtualRange,
  createVirtualLayout,
  DEFAULT_VIRTUAL_ITEM_HEIGHT,
  DEFAULT_VIRTUAL_WINDOW_ITEMS,
} from "../lib/virtual-window.ts";

export interface VirtualMetrics { scrollTop: number; viewportHeight: number }
export interface VirtualWindowOptions {
  itemKeys: readonly string[];
  getScrollElement?: () => HTMLElement | null | undefined;
  getMetrics?: (list: HTMLElement, scrollElement: HTMLElement) => Partial<VirtualMetrics> | null | undefined;
  enabled?: boolean;
  estimatedHeight?: number;
  overscanPx?: number;
  maxItems?: number;
}
export type VirtualScrollAlignment = "start" | "center" | "end";
export interface VirtualWindowResult {
  listRef: RefObject<HTMLElement | null>;
  range: VirtualRange;
  layout: VirtualLayout<string>;
  registerItem(key: string, node: HTMLElement | null): void;
  refreshWindow(scrollTop?: number, viewportHeight?: number): void;
  scrollToIndex(rawIndex: number, align?: VirtualScrollAlignment): void;
  scrollToTop(): void;
}
interface PendingMeasurement { anchor: VirtualAnchor<string> | null }

const DEFAULT_VIEWPORT_HEIGHT = 720;

function finiteViewport(value: number | undefined, fallback = DEFAULT_VIEWPORT_HEIGHT): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function sameRange(left: VirtualRange, right: VirtualRange): boolean {
  return left.start === right.start
    && left.end === right.end
    && left.offsetTop === right.offsetTop
    && left.offsetBottom === right.offsetBottom
    && left.totalHeight === right.totalHeight;
}

function requestFrame(callback: () => void): number {
  if (typeof globalThis.requestAnimationFrame === "function") return globalThis.requestAnimationFrame(callback);
  return globalThis.setTimeout(callback, 16);
}

function cancelFrame(frame: number): void {
  if (typeof globalThis.cancelAnimationFrame === "function") globalThis.cancelAnimationFrame(frame);
  else globalThis.clearTimeout(frame);
}

export function useVirtualWindow({
  itemKeys,
  getScrollElement,
  getMetrics,
  enabled = true,
  estimatedHeight = DEFAULT_VIRTUAL_ITEM_HEIGHT,
  overscanPx = 360,
  maxItems = DEFAULT_VIRTUAL_WINDOW_ITEMS,
}: VirtualWindowOptions): VirtualWindowResult {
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
  const [range, setRange] = useState(() => calculateVirtualRange(currentLayout, {
    scrollTop: 0,
    viewportHeight: DEFAULT_VIEWPORT_HEIGHT,
    overscanPx,
    maxItems,
  }));

  const readMetrics = useCallback((): VirtualMetrics => {
    const list = listRef.current;
    const scrollElement = getScrollElement?.();
    if (getMetrics && list && scrollElement) {
      const metrics = getMetrics(list, scrollElement) ?? {};
      return {
        scrollTop: Math.max(0, typeof metrics.scrollTop === "number" && Number.isFinite(metrics.scrollTop) ? metrics.scrollTop : 0),
        viewportHeight: finiteViewport(metrics.viewportHeight),
      };
    }
    return {
      scrollTop: Math.max(0, scrollElement && Number.isFinite(scrollElement.scrollTop) ? scrollElement.scrollTop : 0),
      viewportHeight: finiteViewport(scrollElement?.clientHeight),
    };
  }, [getMetrics, getScrollElement]);

  const refreshWindow = useCallback((scrollTop = readMetrics().scrollTop, viewportHeight = readMetrics().viewportHeight) => {
    const next = calculateVirtualRange(currentLayout, {
      scrollTop,
      viewportHeight,
      overscanPx,
      maxItems,
    });
    setRange((current) => sameRange(current, next) ? current : next);
    const anchor = currentLayout.anchorAt(scrollTop);
    if (anchor) anchorRef.current = anchor;
  }, [maxItems, overscanPx, readMetrics]);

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

  const preserveAnchorAfterMeasurements = useCallback((anchor: VirtualAnchor<string> | null) => {
    if (!anchor) return;
    const layout = currentLayout;
    let index = anchor.index;
    if (layout.count <= index || itemKeys?.[index] !== anchor.key) index = layout.indexOfKey(anchor.key);
    if (index < 0) return;
    const nextScrollTop = layout.offsetForIndex(index) + anchor.offsetWithinItem;
    const scrollElement = getScrollElement?.();
    const currentScrollTop = readMetrics().scrollTop;
    if (scrollElement && Math.abs(nextScrollTop - currentScrollTop) >= 0.5) {
      scrollElement.scrollTop += nextScrollTop - currentScrollTop;
    }
    anchorRef.current = { key: anchor.key, index, offsetWithinItem: anchor.offsetWithinItem };
  }, [getScrollElement, itemKeys, readMetrics]);

  // Spacer heights must reach the DOM before scrollTop is changed. Otherwise
  // a browser near the bottom clamps the correction against the old height.
  useLayoutEffect(() => {
    const pending = pendingMeasurementRef.current;
    pendingMeasurementRef.current = null;
    if (!enabled || !pending) return;
    preserveAnchorAfterMeasurements(pending.anchor);
    refreshWindow();
  }, [enabled, range, preserveAnchorAfterMeasurements, refreshWindow]);

  useLayoutEffect(() => {
    if (previousKeysRef.current === itemKeys) return;
    previousKeysRef.current = itemKeys;
    const layout = currentLayout;
    const anchor = anchorRef.current;
    layout.setItems(itemKeys);

    let scrollTop = readMetrics().scrollTop;
    if (anchor) {
      const index = layout.indexOfKey(anchor.key);
      if (index >= 0) {
        scrollTop = layout.offsetForIndex(index) + anchor.offsetWithinItem;
        anchorRef.current = { ...anchor, index };
        const scrollElement = enabled ? getScrollElement?.() : null;
        if (scrollElement) {
          const previous = readMetrics().scrollTop;
          scrollElement.scrollTop += scrollTop - previous;
        }
      } else {
        anchorRef.current = null;
      }
    }
    refreshWindow(scrollTop);
  }, [enabled, getScrollElement, itemKeys, readMetrics, refreshWindow]);

  useLayoutEffect(() => {
    if (!enabled || !listRef.current) return undefined;
    const list = listRef.current;
    const scrollElement = getScrollElement?.();
    if (!scrollElement) return undefined;

    let frame = 0;
    let disposed = false;
    const layout = currentLayout;

    function measureNodes(observations: readonly ResizeObserverEntry[] = []): void {
      if (disposed) return;
      const metrics = readMetrics();
      const anchor = layout.anchorAt(metrics.scrollTop);
      let changed = false;

      if (observations.length) {
        for (const observation of observations) {
          const node = observation.target as HTMLElement;
          const key = node.dataset.virtualKey;
          const index = Number(node.dataset.virtualIndex);
          const measured = observation.borderBoxSize?.[0]?.blockSize
            ?? observation.contentRect?.height
            ?? node.getBoundingClientRect?.().height;
          if (key !== undefined) changed = layout.measure(key, measured, index) || changed;
        }
      } else {
        for (const [key, node] of nodesRef.current) {
          changed = layout.measure(key, node.getBoundingClientRect?.().height, Number(node.dataset.virtualIndex)) || changed;
        }
      }

      if (changed) {
        const pending = pendingMeasurementRef.current ?? { anchor };
        pendingMeasurementRef.current = pending;
        const index = pending.anchor ? layout.indexOfKey(pending.anchor.key) : -1;
        const target = index >= 0 && pending.anchor ? layout.offsetForIndex(index) + pending.anchor.offsetWithinItem : metrics.scrollTop;
        refreshWindow(target, metrics.viewportHeight);
      } else {
        refreshWindow(metrics.scrollTop, metrics.viewportHeight);
      }
    }

    const Observer = globalThis.ResizeObserver;
    const observer = Observer ? new Observer((observations) => measureNodes(observations)) : null;
    observerRef.current = observer;
    if (observer) {
      observer.observe(list);
      observer.observe(scrollElement);
      for (const node of nodesRef.current.values()) observer.observe(node);
      measureNodes();
    }

    function scheduleRefresh() {
      if (frame) return;
      frame = requestFrame(() => {
        frame = 0;
        if (observer) refreshWindow();
        else measureNodes();
      });
    }

    scrollElement.addEventListener("scroll", scheduleRefresh, { passive: true });
    globalThis.addEventListener?.("resize", scheduleRefresh, { passive: true });
    scheduleRefresh();

    return () => {
      disposed = true;
      if (frame) cancelFrame(frame);
      scrollElement.removeEventListener("scroll", scheduleRefresh);
      globalThis.removeEventListener?.("resize", scheduleRefresh);
      observer?.disconnect();
      if (observerRef.current === observer) observerRef.current = null;
    };
  }, [enabled, getScrollElement, itemKeys, preserveAnchorAfterMeasurements, readMetrics, refreshWindow]);

  const scrollToIndex = useCallback((rawIndex: number, align: VirtualScrollAlignment = "start") => {
    const layout = currentLayout;
    if (!layout.count) return;
    const index = Math.max(0, Math.min(layout.count - 1, Math.trunc(rawIndex) || 0));
    const metrics = readMetrics();
    const top = layout.offsetForIndex(index);
    const bottom = layout.offsetForIndex(index + 1);
    let target = top;
    if (align === "center") target = top - Math.max(0, (metrics.viewportHeight - (bottom - top)) / 2);
    if (align === "end") target = bottom - metrics.viewportHeight;
    const nextTop = Math.max(0, target);
    const scrollElement = getScrollElement?.();
    if (scrollElement) scrollElement.scrollTop += nextTop - metrics.scrollTop;
    anchorRef.current = { key: itemKeys[index], index, offsetWithinItem: Math.max(0, nextTop - top) };
    refreshWindow(nextTop, metrics.viewportHeight);
  }, [getScrollElement, itemKeys, readMetrics, refreshWindow]);

  const scrollToTop = useCallback(() => {
    const metrics = readMetrics();
    const scrollElement = getScrollElement?.();
    if (scrollElement) scrollElement.scrollTop -= metrics.scrollTop;
    anchorRef.current = currentLayout.anchorAt(0);
    refreshWindow(0, metrics.viewportHeight);
  }, [getScrollElement, readMetrics, refreshWindow]);

  return {
    listRef,
    range,
    layout: currentLayout,
    registerItem,
    refreshWindow,
    scrollToIndex,
    scrollToTop,
  };
}
