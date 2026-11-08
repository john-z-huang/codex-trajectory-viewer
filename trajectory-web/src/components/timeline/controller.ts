import { JSONL_RECORD_TYPES } from "../../lib/conversation-types.ts";
import type { TimelineProps } from "./model.ts";
import { useTimelineEntries } from "./useTimelineEntries.ts";
import { useTimelineReading } from "./useTimelineReading.ts";
import { useTimelineViewport } from "./useTimelineViewport.ts";
import { useTimelineNavigation } from "./navigation/useTimelineNavigation.ts";
import { searchActions, useFindState } from "./navigation/search.ts";

function defaultTimelineProps(input: TimelineProps): TimelineProps {
  const {
    currentLine = 1,
    pageLoading = false,
    searchLoading = false,
    active = true,
    source = "jsonl",
    recordTypes = JSONL_RECORD_TYPES,
  } = input;
  return {
    ...input,
    currentLine,
    pageLoading,
    searchLoading,
    active,
    source,
    recordTypes,
  };
}

/** 组合各自持久的状态；过滤和虚拟卸载不会销毁物理行的阅读位置。 */
export function useTimelineController(input: TimelineProps) {
  const props = defaultTimelineProps(input);
  const model = useTimelineEntries(props);
  const reading = useTimelineReading(model);
  const find = useFindState(model);
  const viewport = useTimelineViewport(model, props.active!);
  const navigation = useTimelineNavigation(
    { props, model, reading, setFindStatus: find.setFindStatus },
    viewport,
  );
  const forms = searchActions({ props, model, find, navigation });
  return { props, model, reading, find, viewport, navigation, forms };
}
export type TimelineController = ReturnType<typeof useTimelineController>;
