import { useEffect, useMemo, useRef } from "react";
import { buildTrajectory } from "../../lib/trajectory/index.ts";
import { projectSqliteTimelineRow } from "../../lib/sqlite-history.ts";
import type { SessionMetadataDto, SqliteSourceDto } from "../../types/api.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";
import { Timeline, type TimelineProps } from "../timeline/index.ts";
import { useSessionEvidence } from "./useSessionEvidence.ts";

type Page = readonly TimelineDisplayFields[];
type SourceProps = TimelineProps & { detail: SessionMetadataDto };
function turnTables(sources: readonly SqliteSourceDto[]) {
  return sources
    .filter((source) => source.database === "thread_history_1.sqlite")
    .map((source) => ({
      ...source,
      tables: source.tables.filter((table) => table.table === "thread_turns"),
    }));
}
function historyEntries(
  sources: readonly SqliteSourceDto[],
  revision?: string,
) {
  const table = sources
    .find((source) => source.database === "thread_history_1.sqlite")
    ?.tables.find((table) => table.table === "thread_items");
  return (
    table?.rows.map((row, index) =>
      projectSqliteTimelineRow(row, index + 1, revision),
    ) ?? []
  );
}

/** 普通翻页只引用最近的投影；更长跨度由用户按批读取，快照变化时立即隔离。 */
function usePages(props: SourceProps, extra: Page) {
  const key = JSON.stringify([
    props.detail.id,
    props.source,
    props.rollout?.revision,
  ]);
  const previous = useRef<{ key: string; pages: Page[] }>({ key, pages: [] });
  const pages = useMemo(() => {
    const current = props.entries;
    const recent = previous.current.key === key ? previous.current.pages : [];
    const others = recent.filter(
      (page) => page[0]?.lineNumber !== current[0]?.lineNumber,
    );
    return [...others.slice(-3), current];
  }, [key, props.entries]);
  useEffect(() => {
    previous.current = { key, pages };
  }, [key, pages]);
  return useMemo(() => {
    const index = new Map<number, TimelineDisplayFields>();
    for (const page of [extra, ...pages])
      for (const entry of page) index.set(entry.lineNumber, entry);
    return [...index.values()].sort((a, b) => a.lineNumber - b.lineNumber);
  }, [extra, pages]);
}

function useSupplement(props: SourceProps, sqlite: boolean) {
  const detail = props.detail;
  const data = useSessionEvidence({
    detail: sqlite
      ? detail
      : { ...detail, supplement: [], supplementRevision: undefined },
    rollout: sqlite ? null : props.rollout,
    tabId: props.tabId,
    active: props.active !== false,
    deferred: true,
  });
  const extra = useMemo(
    () =>
      sqlite
        ? historyEntries(data.sources, data.supplementRevision)
        : data.entries,
    [sqlite, data.sources, data.entries, data.supplementRevision],
  );
  return { data, extra };
}

export function SourceTimeline(props: SourceProps) {
  const { detail, rollout } = props;
  const sqlite = props.source === "sqlite";
  const { data, extra } = useSupplement(props, sqlite);
  const entries = usePages(props, extra);
  const complete =
    entries.length === (rollout?.totalLines ?? props.entries.length);
  const trajectory = useMemo(
    () =>
      buildTrajectory({
        sessionId: detail.id,
        threadId: detail.threadId ?? detail.sessionId,
        revision: rollout?.revision,
        supplementRevision: detail.supplementRevision,
        entries: sqlite ? [] : entries,
        sources: sqlite ? turnTables(detail.supplement) : [],
        historyEntries: sqlite ? entries : undefined,
        historyPageSize: rollout?.pageSize,
        rolloutComplete: sqlite || complete,
        historyComplete: !sqlite || complete,
        mode: sqlite ? "sqlite" : "jsonl",
      }),
    [entries, detail, rollout, sqlite, complete],
  );
  return (
    <Timeline
      {...props}
      trajectory={trajectory}
      progress={{
        loaded: entries.length,
        loading: data.loading,
        error: data.error,
        loadMore: complete ? undefined : data.loadMore,
      }}
    />
  );
}
