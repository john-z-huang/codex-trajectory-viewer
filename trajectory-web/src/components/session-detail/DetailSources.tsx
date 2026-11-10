import { SessionSourceTabs } from "./SessionSourceTabs.tsx";
import { Timeline } from "../timeline/index.ts";
import { SqliteSupplement } from "../sqlite/index.ts";
import type { SessionDetailProps } from "./detail-model.ts";
import { UnifiedTimeline } from "../unified-timeline/index.ts";
export function DetailSources(props: SessionDetailProps) {
  const { detail, tabId, active = true } = props;
  return (
    <SessionSourceTabs
      active={active}
      tabId={tabId}
      unified={(sourceActive) => (
        <UnifiedTimeline
          key={JSON.stringify([
            detail.id,
            props.rollout?.revision,
            detail.supplementRevision,
          ])}
          detail={detail}
          rollout={props.rollout}
          active={sourceActive}
          tabId={tabId}
        />
      )}
      jsonl={(sourceActive) => (
        <Timeline
          entries={props.timeline}
          rollout={props.rollout}
          currentLine={props.currentLine}
          pageLoading={props.pageLoading}
          searchLoading={props.searchLoading}
          sessionId={detail.id}
          tabId={tabId}
          active={sourceActive}
          onNavigateLine={props.onNavigateLine}
          onSearch={props.onSearch}
          onRevisionStale={props.onRevisionStale}
        />
      )}
      sqlite={(sourceActive) => (
        <SqliteSupplement
          sources={detail.supplement}
          active={sourceActive}
          historyLoading={props.historyLoading}
          historySearchLoading={props.historySearchLoading}
          onLoadHistoryPage={props.onLoadHistoryPage}
          onSearchHistory={props.onSearchHistory}
          revision={detail.supplementRevision}
          tabId={tabId}
        />
      )}
    />
  );
}
