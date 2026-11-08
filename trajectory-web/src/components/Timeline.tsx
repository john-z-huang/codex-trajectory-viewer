import { useTimelineController } from "./timeline/controller.ts";
import { TimelineView } from "./timeline/TimelineView.tsx";
import type { TimelineProps } from "./timeline/model.ts";

export type { TimelineProps } from "./timeline/model.ts";

export function Timeline(props: TimelineProps) {
  return <TimelineView context={useTimelineController(props)} />;
}
