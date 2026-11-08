import type { RefObject } from "react";
import type {
  VirtualAnchor,
  VirtualLayout,
  VirtualRange,
} from "../../lib/virtual-window.ts";
export interface VirtualMetrics {
  scrollTop: number;
  viewportHeight: number;
}
export interface VirtualWindowOptions {
  itemKeys: readonly string[];
  getScrollElement?: () => HTMLElement | null | undefined;
  getMetrics?: (
    list: HTMLElement,
    scrollElement: HTMLElement,
  ) => Partial<VirtualMetrics> | null | undefined;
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
export interface PendingMeasurement {
  anchor: VirtualAnchor<string> | null;
}
