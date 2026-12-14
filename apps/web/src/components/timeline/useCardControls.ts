import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import type { BodyCursor } from "../../types/timeline.ts";
import { contentSummary, normalizedCursor } from "./content-model.ts";
import type { TimelineEventCardProps } from "./model.ts";

function useControlState() {
  const [highlighted, setHighlighted] = useState(false);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  return {
    highlighted,
    setHighlighted,
    highlightTimer,
    bodyRef,
  };
}
type ControlState = ReturnType<typeof useControlState>;

function toggleCollapse(
  props: TimelineEventCardProps,
  state: ControlState,
): void {
  const nextCollapsed = !props.collapsed;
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
  event: SyntheticEvent<HTMLDetailsElement>,
): void {
  const open = event.currentTarget.open;
  if (open === Boolean(props.rawExpanded)) return;
  props.onRawExpandedChange(props.readingKey, open);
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
      props.onBodyCursorChange(props.readingKey, cursor),
    [props.onBodyCursorChange, props.readingKey],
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
      onRawToggle(props, event),
  };
}
