import { lazy, Suspense, useEffect, useState } from "react";
import { SessionSourceTabs } from "./SessionSourceTabs.tsx";
import { SourceTimeline } from "../session-evidence/index.ts";
import { SqliteSupplement } from "../sqlite/index.ts";
import type { SessionDetailProps } from "./detail-model.ts";
const SessionTree = lazy(async () => ({
  default: (await import("../session-tree/index.ts")).SessionTree,
}));
const SessionAggregate = lazy(async () => ({
  default: (await import("../session-aggregate/index.ts")).SessionAggregate,
}));
interface SourceProps {
  props: SessionDetailProps;
  active: boolean;
}
function useEntered(active: boolean) {
  const [entered, setEntered] = useState(active);
  useEffect(() => {
    if (active) setEntered(true);
  }, [active]);
  return entered || active;
}
function AggregateSource({ props, active }: SourceProps) {
  if (!useEntered(active)) return null;
  return (
    <Suspense fallback={<p role="status">正在加载聚合轨迹…</p>}>
      <SessionAggregate {...props} active={active} />
    </Suspense>
  );
}
function TreeSource({ props, active }: SourceProps) {
  if (!useEntered(active)) return null;
  return (
    <Suspense fallback={<p role="status">正在加载会话树…</p>}>
      <SessionTree
        key={JSON.stringify([
          props.detail.id,
          props.rollout?.revision,
          props.detail.supplementRevision,
          props.detail.treeHistory?.prefixes.map((p) => [
            p.source.id,
            p.rollout.revision,
            p.lineLimit,
          ]),
        ])}
        detail={props.detail}
        rollout={props.rollout}
        active={active}
        tabId={props.tabId}
        onOpenSession={props.onOpenSession}
      />
    </Suspense>
  );
}
export function DetailSources(props: SessionDetailProps) {
  const { detail, tabId, active = true } = props;
  return (
    <SessionSourceTabs
      active={active}
      tabId={tabId}
      destination={props.destination}
      aggregate={(sourceActive) => (
        <AggregateSource props={props} active={sourceActive} />
      )}
      tree={(sourceActive) => (
        <TreeSource props={props} active={sourceActive} />
      )}
      jsonl={(sourceActive) => (
        <SourceTimeline
          detail={detail}
          entries={props.timeline}
          destination={props.destination}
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
          destination={props.destination}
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
