import { useTimelineController } from "./controller.ts";
import { TimelineView } from "./TimelineView.tsx";
import type { TimelineProps } from "./model.ts";

export type { TimelineProps } from "./model.ts";

export function Timeline(props: TimelineProps) {
  return <TimelineView context={useTimelineController(props)} />;
}
