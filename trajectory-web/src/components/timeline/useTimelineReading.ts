import { useCallback, useEffect, useRef, useState } from "react";
import type { BodyCursor, ReadingState } from "../../types/timeline.ts";
import {
  defaultReadingState,
  EMPTY_RAW_OFFSET_HISTORY,
  EMPTY_READING_STATE,
} from "./entries.ts";
import type { RawOffsetMode } from "./model.ts";
import type { TimelineEntries } from "./useTimelineEntries.ts";

function useReadingStore(revision: string | number) {
  const readingStateRef = useRef(new Map<number, ReadingState>());
  const readingScopeRef = useRef(revision);
  const pendingCenterEntryId = useRef<string | null>(null);
  const [readingRevision, setReadingRevision] = useState(0);
  return {
    readingStateRef,
    readingScopeRef,
    pendingCenterEntryId,
    readingRevision,
    setReadingRevision,
  };
}
type ReadingStore = ReturnType<typeof useReadingStore>;
type ReadingUpdate = (state: ReadingState) => ReadingState;

function isDefault(state: ReadingState): boolean {
  return (
    !state.collapsed &&
    !state.rawExpanded &&
    state.rawOffset === 0 &&
    state.rawOffsetHistory.length === 0 &&
    state.bodyCursor.pageIndex === 0 &&
    state.bodyCursor.partIndex === 0 &&
    state.bodyCursor.fragmentIndex === 0
  );
}

function updateReading(
  store: ReadingStore,
  line: number,
  update: ReadingUpdate,
): void {
  const current =
    store.readingStateRef.current.get(line) ?? defaultReadingState();
  const next = update(current);
  if (isDefault(next)) store.readingStateRef.current.delete(line);
  else store.readingStateRef.current.set(line, next);
  store.setReadingRevision((revision) => revision + 1);
}

function reviseReading(store: ReadingStore, model: TimelineEntries): void {
  if (store.readingScopeRef.current === model.revision) return;
  for (const [line, state] of store.readingStateRef.current) {
    if (line > model.totalLines) {
      store.readingStateRef.current.delete(line);
      continue;
    }
    if (state.rawOffset !== 0 || (state.rawOffsetHistory?.length ?? 0) > 0)
      store.readingStateRef.current.set(line, {
        ...state,
        rawOffset: 0,
        rawOffsetHistory: EMPTY_RAW_OFFSET_HISTORY,
      });
  }
  store.readingScopeRef.current = model.revision;
  store.pendingCenterEntryId.current = null;
  store.setReadingRevision((revision) => revision + 1);
}

function metaVisible(body: HTMLElement | null): boolean {
  const card = body?.closest(".event-card");
  if (!card) return false;
  const panel = card.closest<HTMLElement>(".session-tab-panel");
  const meta = card.querySelector(".event-meta");
  if (!panel || !meta) return false;
  const metaRect = meta.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const height = panel.clientHeight || panelRect.height || 0;
  return (
    metaRect.bottom > panelRect.top && metaRect.top < panelRect.top + height
  );
}

function readState(
  store: ReadingStore,
  line: number,
  revision: string | number,
): ReadingState {
  const saved = store.readingStateRef.current.get(line) ?? EMPTY_READING_STATE;
  return store.readingScopeRef.current === revision
    ? saved
    : { ...saved, rawOffset: 0, rawOffsetHistory: EMPTY_RAW_OFFSET_HISTORY };
}

export function useTimelineReading(model: TimelineEntries) {
  const store = useReadingStore(model.revision);
  const update = useCallback(
    (line: number, change: ReadingUpdate) => updateReading(store, line, change),
    [],
  );
  useEffect(
    () => reviseReading(store, model),
    [model.entryKeys, model.revision],
  );
  const toggleCollapse = useCallback(
    (
      line: number,
      collapsed: boolean,
      body: HTMLElement | null,
      eventId: string,
    ) => {
      store.pendingCenterEntryId.current = null;
      if (collapsed && !metaVisible(body))
        store.pendingCenterEntryId.current = eventId;
      update(line, (current) => ({
        ...current,
        collapsed,
        rawExpanded: collapsed ? false : current.rawExpanded,
      }));
    },
    [update],
  );
  const actions = useRawReadingActions(update);
  return {
    ...store,
    readState: (line: number) => readState(store, line, model.revision),
    toggleCollapse,
    ...actions,
  };
}

function useRawReadingActions(
  update: (line: number, change: ReadingUpdate) => void,
) {
  const setRawExpanded = useCallback(
    (line: number, rawExpanded: boolean) =>
      update(line, (current) => ({ ...current, rawExpanded })),
    [update],
  );
  const setBodyCursor = useCallback(
    (line: number, bodyCursor: BodyCursor) =>
      update(line, (current) => ({ ...current, bodyCursor })),
    [update],
  );
  const setRawOffset = useCallback(
    (line: number, offset: number, direction: RawOffsetMode = "push") => {
      if (!Number.isSafeInteger(offset) || offset < 0) return;
      update(line, (current) => {
        const history = [...(current.rawOffsetHistory ?? [])];
        if (direction === "back") history.pop();
        else history.push(current.rawOffset ?? 0);
        return {
          ...current,
          rawOffset: offset,
          rawOffsetHistory: history.slice(-64),
        };
      });
    },
    [update],
  );
  return { setRawExpanded, setBodyCursor, setRawOffset };
}
export type TimelineReading = ReturnType<typeof useTimelineReading>;
