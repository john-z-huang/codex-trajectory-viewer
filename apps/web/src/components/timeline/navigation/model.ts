import type { Dispatch, RefObject, SetStateAction } from "react";
import type { PendingNavigation, TimelineProps } from "../model.ts";
import type { TimelineEntries } from "../useTimelineEntries.ts";
import type { TimelineReading } from "../useTimelineReading.ts";
import type { TimelineViewport } from "../useTimelineViewport.ts";

export interface NavigationState {
  activeRef: RefObject<boolean>;
  scopeRef: RefObject<string | number>;
  focusedEntryRef: RefObject<{ lineNumber: number; index: number } | null>;
  pendingFocusRef: RefObject<{ lineNumber: number; reveal?: boolean } | null>;
  pendingNavigationRef: RefObject<PendingNavigation | null>;
  focusRequest: number;
  setFocusRequest: Dispatch<SetStateAction<number>>;
}
export interface NavigationInput {
  props: TimelineProps;
  model: TimelineEntries;
  reading: TimelineReading;
  setFindStatus: (message: string) => void;
}
export interface NavigationContext extends NavigationInput {
  state: NavigationState;
  viewport: TimelineViewport;
}
