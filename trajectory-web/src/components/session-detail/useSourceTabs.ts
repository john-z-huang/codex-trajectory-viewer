import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import {
  SOURCES,
  type SessionSource,
  type SessionSourceTabsProps,
} from "./source-tabs-model.ts";
function useSourceState(props: SessionSourceTabsProps) {
  const { tabId } = props;
  const [selectedSource, setSelectedSource] = useState<SessionSource>("jsonl");
  const id = useId();
  const savedScrollTops = useRef(new Map<SessionSource, number>());
  const previousSource = useRef(selectedSource);

  return {
    selectedSource,
    setSelectedSource,
    id,
    savedScrollTops,
    previousSource,
    tabId,
    sources: SOURCES.filter((source) => props[source.id] !== undefined),
  };
}
type SourceState = ReturnType<typeof useSourceState>;
function selectSource(
  state: SourceState,
  source: SessionSource,
  event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>,
) {
  if (source === state.selectedSource) return;
  const operationId = createLogId();
  browserLogger.log(
    "browser_source",
    {
      action: "switch",
      data_source: source,
      tab_id: state.tabId,
      operation_id: operationId,
    },
    { operation_id: operationId, tab_id: state.tabId },
  );
  const panel = event.currentTarget.closest(".session-tab-panel");
  if (panel)
    state.savedScrollTops.current.set(state.selectedSource, panel.scrollTop);
  state.setSelectedSource(source);
}
function tabKey(
  state: SourceState,
  event: KeyboardEvent<HTMLButtonElement>,
  currentIndex: number,
) {
  let nextIndex: number;
  if (event.key === "ArrowRight")
    nextIndex = (currentIndex + 1) % state.sources.length;
  else if (event.key === "ArrowLeft")
    nextIndex =
      (currentIndex + state.sources.length - 1) % state.sources.length;
  else if (event.key === "Home") nextIndex = 0;
  else if (event.key === "End") nextIndex = state.sources.length - 1;
  else return;
  event.preventDefault();
  const tabs = [
    ...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]',
    ) ?? []),
  ];
  const next = tabs[nextIndex];
  if (!next) return;
  selectSource(state, state.sources[nextIndex].id, event);
  next.focus();
}
export function useSourceTabs(props: SessionSourceTabsProps) {
  const state = useSourceState(props);
  useLayoutEffect(() => {
    const source = props.destination?.source;
    if (!source || source === state.selectedSource) return;
    const panel = globalThis.document
      ?.getElementById(state.id + "-panel-" + state.selectedSource)
      ?.closest(".session-tab-panel");
    if (panel)
      state.savedScrollTops.current.set(state.selectedSource, panel.scrollTop);
    state.setSelectedSource(source);
  }, [props.destination]);
  const { id, selectedSource, previousSource, savedScrollTops } = state;
  useLayoutEffect(() => {
    if (previousSource.current === selectedSource) return;
    previousSource.current = selectedSource;
    const scrollPanel = globalThis.document
      ?.getElementById(`${id}-panel-${selectedSource}`)
      ?.closest(".session-tab-panel");
    if (scrollPanel)
      scrollPanel.scrollTop = savedScrollTops.current.get(selectedSource) ?? 0;
  }, [id, selectedSource]);

  return {
    ...state,
    selectSource: (
      source: SessionSource,
      event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>,
    ) => selectSource(state, source, event),
    onTabKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number) =>
      tabKey(state, event, index),
  };
}
