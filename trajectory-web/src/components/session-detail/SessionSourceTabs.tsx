import { useSourceTabs } from "./useSourceTabs.ts";
import {
  type SessionSource,
  type SourceContent,
  type SessionSourceTabsProps,
} from "./source-tabs-model.ts";
export type { SessionSourceTabsProps } from "./source-tabs-model.ts";
function SourceTabList({ state }: { state: ReturnType<typeof useSourceTabs> }) {
  return (
    <div
      className="session-source-tablist"
      role="tablist"
      aria-label="会话数据来源"
    >
      {state.sources.map((source, index) => {
        const selected = state.selectedSource === source.id;
        return (
          <button
            type="button"
            role="tab"
            id={`${state.id}-tab-${source.id}`}
            aria-selected={selected}
            aria-controls={`${state.id}-panel-${source.id}`}
            tabIndex={selected ? 0 : -1}
            className={
              selected ? "session-source-tab active" : "session-source-tab"
            }
            key={source.id}
            onClick={(event) => state.selectSource(source.id, event)}
            onKeyDown={(event) => state.onTabKeyDown(event, index)}
          >
            {source.label}
          </button>
        );
      })}
    </div>
  );
}
function SourcePanel({
  id,
  source,
  selected,
  active,
  content,
}: {
  id: string;
  source: SessionSource;
  selected: SessionSource;
  active: boolean;
  content: SourceContent;
}) {
  return (
    <div
      className="session-source-panel"
      id={`${id}-panel-${source}`}
      role="tabpanel"
      aria-labelledby={`${id}-tab-${source}`}
      tabIndex={0}
      hidden={selected !== source}
    >
      {typeof content === "function"
        ? content(active && selected === source)
        : content}
    </div>
  );
}
export function SessionSourceTabs(props: SessionSourceTabsProps) {
  const state = useSourceTabs(props);
  return (
    <div className="session-source-tabs">
      <SourceTabList state={state} />
      {state.sources.map(({ id }) => (
        <SourcePanel
          key={id}
          id={state.id}
          source={id}
          selected={state.selectedSource}
          active={props.active !== false}
          content={props[id]}
        />
      ))}
    </div>
  );
}
