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
export function SessionSourceTabs({
  active = true,
  tabId,
  jsonl,
  sqlite,
  unified,
  tree,
}: SessionSourceTabsProps) {
  const state = useSourceTabs(tabId, unified !== undefined, tree !== undefined);
  return (
    <div className="session-source-tabs">
      <SourceTabList state={state} />
      <SourcePanel
        id={state.id}
        source="jsonl"
        selected={state.selectedSource}
        active={active}
        content={jsonl}
      />
      <SourcePanel
        id={state.id}
        source="sqlite"
        selected={state.selectedSource}
        active={active}
        content={sqlite}
      />
      {unified !== undefined && (
        <SourcePanel
          id={state.id}
          source="unified"
          selected={state.selectedSource}
          active={active}
          content={unified}
        />
      )}
      {tree !== undefined && (
        <SourcePanel
          id={state.id}
          source="tree"
          selected={state.selectedSource}
          active={active}
          content={tree}
        />
      )}
    </div>
  );
}
