import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import type { BodyCursor } from "../../types/timeline.ts";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import { contentSummary, normalizedCursor } from "./content-model.ts";
import type { TimelineEventCardProps } from "./model.ts";

function useControlState() {
  const [highlighted, setHighlighted] = useState(false);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rawOperationIdRef = useRef<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  return {
    highlighted,
    setHighlighted,
    highlightTimer,
    rawOperationIdRef,
    bodyRef,
  };
}
type ControlState = ReturnType<typeof useControlState>;

function toggleCollapse(
  props: TimelineEventCardProps,
  state: ControlState,
): void {
  const nextCollapsed = !props.collapsed;
  const operationId = createLogId();
  browserLogger.log(
    "browser_navigation",
    {
      action: nextCollapsed ? "collapse" : "expand",
      data_source: props.dataSource ?? "jsonl",
      line: props.entry.lineNumber,
      outcome: "success",
      operation_id: operationId,
    },
    { operation_id: operationId, tab_id: props.tabId },
  );
  if (nextCollapsed) {
    if (state.highlightTimer.current)
      clearTimeout(state.highlightTimer.current);
    state.setHighlighted(true);
    state.highlightTimer.current = setTimeout(() => {
      state.highlightTimer.current = null;
      state.setHighlighted(false);
    }, 3000);
  }
  if (props.rawExpanded) props.onRawExpandedChange(props.readingKey, false);
  props.onToggleCollapse(
    props.readingKey,
    nextCollapsed,
    state.bodyRef.current,
    props.entryId,
  );
}

function onRawToggle(
  props: TimelineEventCardProps,
  state: ControlState,
  event: SyntheticEvent<HTMLDetailsElement>,
): void {
  const open = event.currentTarget.open;
  if (open === Boolean(props.rawExpanded)) return;
  const operationId = createLogId();
  state.rawOperationIdRef.current = operationId;
  browserLogger.log(
    "browser_raw",
    {
      action: open ? "expand" : "collapse",
      data_source: props.dataSource ?? "jsonl",
      line: props.entry.lineNumber,
      offset: props.rawOffset ?? 0,
      outcome: "success",
      operation_id: operationId,
    },
    { operation_id: operationId, tab_id: props.tabId },
  );
  props.onRawExpandedChange(props.readingKey, open);
}

function changeCursor(
  props: TimelineEventCardProps,
  pageCount: number,
  cursor: BodyCursor,
): void {
  const operationId = createLogId();
  browserLogger.log(
    "browser_navigation",
    {
      action: "fragment",
      data_source: props.dataSource ?? "jsonl",
      line: props.entry.lineNumber,
      page: Number.isSafeInteger(cursor?.pageIndex)
        ? cursor.pageIndex + 1
        : undefined,
      offset: Number.isSafeInteger(cursor?.fragmentIndex)
        ? cursor.fragmentIndex
        : undefined,
      count: pageCount,
      outcome: "success",
      operation_id: operationId,
    },
    { operation_id: operationId, tab_id: props.tabId },
  );
  props.onBodyCursorChange(props.readingKey, cursor);
}

export function useCardControls(props: TimelineEventCardProps) {
  const state = useControlState();
  const summary = useMemo(() => contentSummary(props.entry), [props.entry]);
  const virtualRef = useCallback(
    (node: HTMLElement | null) => props.registerItem(props.entryId, node),
    [props.entryId, props.registerItem],
  );
  const handleBodyCursorChange = useCallback(
    (_entryId: string, cursor: BodyCursor) =>
      changeCursor(props, summary.pageCount, cursor),
    [
      props.dataSource,
      props.entry.lineNumber,
      props.onBodyCursorChange,
      props.readingKey,
      summary.pageCount,
      props.tabId,
    ],
  );
  useEffect(
    () => () => {
      if (state.highlightTimer.current)
        clearTimeout(state.highlightTimer.current);
    },
    [],
  );
  return {
    ...state,
    summary,
    virtualRef,
    safeCursor: normalizedCursor(props.entry, props.bodyCursor),
    handleBodyCursorChange,
    toggleCollapse: () => toggleCollapse(props, state),
    onRawToggle: (event: SyntheticEvent<HTMLDetailsElement>) =>
      onRawToggle(props, state, event),
  };
}
