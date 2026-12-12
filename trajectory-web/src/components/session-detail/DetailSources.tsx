import { SessionSourceTabs } from "./SessionSourceTabs.tsx";
import { SourceTimeline } from "../session-evidence/index.ts";
import { SqliteSupplement } from "../sqlite/index.ts";
import type { SessionDetailProps } from "./detail-model.ts";
import { SessionTree } from "../session-tree/index.ts";
function TreeSource({
  props,
  active,
}: {
  props: SessionDetailProps;
  active: boolean;
}) {
  return (
    <SessionTree
      key={JSON.stringify([
        props.detail.id,
        props.rollout?.revision,
        props.detail.supplementRevision,
      ])}
      detail={props.detail}
      rollout={props.rollout}
      active={active}
      tabId={props.tabId}
    />
  );
}
export function DetailSources(props: SessionDetailProps) {
  const { detail, tabId, active = true } = props;
  return (
    <SessionSourceTabs
      active={active}
      tabId={tabId}
      tree={(sourceActive) => (
        <TreeSource props={props} active={sourceActive} />
      )}
      jsonl={(sourceActive) => (
        <SourceTimeline
          detail={detail}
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
          detail={detail}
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
