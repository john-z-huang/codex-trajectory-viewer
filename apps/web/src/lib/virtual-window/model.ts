export interface VirtualAnchor<Key> {
  key: Key;
  index: number;
  offsetWithinItem: number;
}
export interface VirtualLayoutOptions<Key> {
  itemKeys?: readonly Key[];
  estimatedHeight?: number;
  maxMeasurements?: number;
}
export interface VirtualLayout<Key = string> {
  readonly count: number;
  readonly measuredCount: number;
  readonly totalHeight: number;
  readonly estimatedHeight: number;
  offsetForIndex(index: number): number;
  findIndexAt(offset: number): number;
  anchorAt(offset: number): VirtualAnchor<Key> | null;
  indexOfKey(key: Key): number;
  measure(key: Key, rawHeight: number, indexHint?: number): boolean;
  setItems(nextKeys: readonly Key[]): boolean;
}
export interface VirtualRangeOptions {
  scrollTop?: number;
  viewportHeight?: number;
  overscanPx?: number;
  maxItems?: number;
}
export interface VirtualRange {
  start: number;
  end: number;
  offsetTop: number;
  offsetBottom: number;
  totalHeight: number;
}

export const DEFAULT_VIRTUAL_ITEM_HEIGHT = 176;
export const DEFAULT_MAX_MEASUREMENTS = 2048;
export const DEFAULT_VIRTUAL_WINDOW_ITEMS = 100;

export function finitePositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function boundedIndex(index: number, count: number): number {
  return Math.max(0, Math.min(count, Math.trunc(index) || 0));
}
