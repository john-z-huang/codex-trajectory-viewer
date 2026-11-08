import type {
  TimelineDisplayFields,
  ReadingState,
} from "../../types/timeline.ts";

export const TIMELINE_OVERSCAN_PX = 520;

export const TIMELINE_MAX_MOUNTED_CARDS = 100;

export function entryKey(entry: TimelineDisplayFields): string {
  const revision = entry.originalLocator?.revision;
  return revision
    ? `${revision}:${entry.lineNumber}`
    : String(entry.lineNumber);
}

export function hasEntryText(
  entry: TimelineDisplayFields,
  query: string,
): boolean {
  const candidates = [
    entry.text,
    ...(entry.contentParts ?? []).map((part) => part.text),
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.includes(query)) return true;
  }
  return false;
}

export const EMPTY_BODY_CURSOR = Object.freeze({
  pageIndex: 0,
  partIndex: 0,
  fragmentIndex: 0,
});

export const EMPTY_RAW_OFFSET_HISTORY = Object.freeze([]);

export const EMPTY_READING_STATE = Object.freeze({
  collapsed: false,
  rawExpanded: false,
  bodyCursor: EMPTY_BODY_CURSOR,
  rawOffset: 0,
  rawOffsetHistory: EMPTY_RAW_OFFSET_HISTORY,
});

export function defaultReadingState(): ReadingState {
  return {
    collapsed: false,
    rawExpanded: false,
    bodyCursor: EMPTY_BODY_CURSOR,
    rawOffset: 0,
    rawOffsetHistory: [],
  };
}

export function timelineMetrics(list: HTMLElement, panel: HTMLElement) {
  const listRect = list.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const topInViewport = listRect.top - panelRect.top;
  const visibleTop = Math.max(0, -topInViewport);
  const listHeight = list.clientHeight || listRect.height;
  const visibleBottom = Math.max(
    0,
    Math.min(
      listHeight || Number.MAX_SAFE_INTEGER,
      panelRect.height - topInViewport,
    ),
  );
  return {
    scrollTop: visibleTop,
    viewportHeight: Math.max(0, visibleBottom - visibleTop),
  };
}
