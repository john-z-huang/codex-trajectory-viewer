import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { DEFAULT_VIRTUAL_ITEM_HEIGHT } from "../../lib/virtual-window.ts";
import { useVirtualWindow } from "../../hooks/useVirtualWindow.ts";
import {
  timelineMetrics,
  TIMELINE_MAX_MOUNTED_CARDS,
  TIMELINE_OVERSCAN_PX,
} from "./entries.ts";
import type { TimelineEntries } from "./useTimelineEntries.ts";

function retainVisible(current: Set<string>, ids: Set<string>): Set<string> {
  const next = new Set([...current].filter((id) => ids.has(id)));
  return next.size === current.size ? current : next;
}

function applyVisibility(
  current: Set<string>,
  observations: IntersectionObserverEntry[],
): Set<string> {
  let next = current;
  for (const observation of observations) {
    const id = (observation.target as HTMLElement).dataset.eventKey!;
    const visible =
      observation.isIntersecting && observation.intersectionRatio > 0;
    if (visible === current.has(id)) continue;
    if (next === current) next = new Set(current);
    if (visible) next.add(id);
    else next.delete(id);
  }
  return next;
}

interface VisibilityContext {
  timeline: RefObject<HTMLDivElement | null>;
  generation: RefObject<number>;
  active: boolean;
  panel: () => HTMLElement | null;
  setVisible: (
    update: Set<string> | ((current: Set<string>) => Set<string>),
  ) => void;
}

function observeCards(context: VisibilityContext): (() => void) | undefined {
  const timeline = context.timeline.current;
  const panel = context.panel();
  const Observer = globalThis.IntersectionObserver;
  if (!context.active || !timeline || !panel || !Observer) {
    context.generation.current += 1;
    if (!context.active) context.setVisible(new Set());
    return undefined;
  }
  const generation = ++context.generation.current;
  const cards = timeline.querySelectorAll<HTMLElement>(".event-card");
  context.setVisible((current) =>
    retainVisible(
      current,
      new Set([...cards].map((card) => card.dataset.eventKey!)),
    ),
  );
  const observer = new Observer(
    (observations) => {
      if (context.generation.current !== generation) return;
      context.setVisible((current) => applyVisibility(current, observations));
    },
    { root: panel, threshold: 0 },
  );
  cards.forEach((card) => observer.observe(card));
  return () => {
    observer.disconnect();
    if (context.generation.current === generation)
      context.generation.current += 1;
  };
}

export function useTimelineViewport(model: TimelineEntries, active: boolean) {
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const getScrollElement = useCallback(
    () =>
      timelineRef.current?.closest<HTMLElement>(".session-tab-panel") ?? null,
    [],
  );
  const virtualWindow = useVirtualWindow({
    itemKeys: model.entryKeys,
    getScrollElement,
    getMetrics: timelineMetrics,
    enabled: active,
    estimatedHeight: DEFAULT_VIRTUAL_ITEM_HEIGHT,
    overscanPx: TIMELINE_OVERSCAN_PX,
    maxItems: TIMELINE_MAX_MOUNTED_CARDS,
  });
  const setTimelineRef = useCallback(
    (node: HTMLDivElement | null) => {
      timelineRef.current = node;
      virtualWindow.listRef.current = node;
    },
    [virtualWindow.listRef],
  );
  const visibleEntryIds = useVisibleEntries(model, {
    active,
    timeline: timelineRef,
    panel: getScrollElement,
    range: virtualWindow.range,
  });
  return {
    timelineRef,
    getScrollElement,
    virtualWindow,
    setTimelineRef,
    visibleEntryIds,
  };
}

interface VisibilityOptions {
  active: boolean;
  timeline: RefObject<HTMLDivElement | null>;
  panel: () => HTMLElement | null;
  range: ReturnType<typeof useVirtualWindow>["range"];
}

function useVisibleEntries(model: TimelineEntries, options: VisibilityOptions) {
  const generation = useRef(0);
  const [visibleEntryIds, setVisible] = useState(() => new Set<string>());
  useEffect(() => {
    setVisible((current) => retainVisible(current, new Set(model.entryKeys)));
  }, [model.entryKeys, model.revision]);
  useEffect(
    () =>
      observeCards({
        timeline: options.timeline,
        generation,
        active: options.active,
        panel: options.panel,
        setVisible,
      }),
    [
      options.active,
      model.entryKeys,
      options.panel,
      options.range.start,
      options.range.end,
    ],
  );
  return visibleEntryIds;
}
export type TimelineViewport = ReturnType<typeof useTimelineViewport>;
