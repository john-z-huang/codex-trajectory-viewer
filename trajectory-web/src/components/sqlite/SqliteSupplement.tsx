import { useCallback, useMemo, useState } from "react";
import { SqliteSessionInfo } from "./SqliteSessionInfo.tsx";
import { Timeline } from "../timeline/index.ts";
import { SourceTimeline } from "../session-evidence/index.ts";
import {
  projectSqliteTimelineRow,
  SQLITE_ITEM_TYPES,
} from "../../lib/sqlite-history.ts";
import type {
  HistorySearchDto,
  SessionMetadataDto,
  SqliteSourceDto,
  SqliteTableDto,
} from "../../types/api.ts";
import type { RequestContext } from "../../hooks/useSessionDetail.ts";

export interface SqliteSupplementProps {
  detail?: SessionMetadataDto;
  sources?: readonly SqliteSourceDto[] | null;
  active?: boolean;
  tabId?: string;
  historyLoading?: boolean;
  historySearchLoading?: boolean;
  revision?: string;
  onLoadHistoryPage?: (
    page: number,
    context?: RequestContext,
  ) => void | Promise<void>;
  onSearchHistory?: (
    query: string,
    afterIndex: number,
    context?: RequestContext,
  ) => HistorySearchDto | undefined | Promise<HistorySearchDto | undefined>;
}

interface SqliteHistoryTimelineProps extends Omit<
  SqliteSupplementProps,
  "sources"
> {
  table: SqliteTableDto;
}

const EMPTY_ROWS: readonly Record<string, unknown>[] = Object.freeze([]);

function useHistoryTimeline({
  table,
  revision,
  onLoadHistoryPage,
  onSearchHistory,
}: SqliteHistoryTimelineProps) {
  const rows = Array.isArray(table.rows) ? table.rows : EMPTY_ROWS;
  const pageSize = table.pagination?.pageSize ?? 50;
  const page = table.pagination?.page ?? 1;
  const startLine = (page - 1) * pageSize + 1;
  const [currentLine, setCurrentLine] = useState(0);
  const entries = useMemo(
    () =>
      rows.map((row, index) =>
        projectSqliteTimelineRow(row, startLine + index, revision ?? "sqlite"),
      ),
    [rows, startLine, revision],
  );
  const rollout = useMemo(
    () => ({
      revision: revision ?? "sqlite",
      startLine,
      pageSize,
      totalLines: table.pagination?.totalRows ?? rows.length,
    }),
    [revision, startLine, pageSize, table.pagination?.totalRows, rows.length],
  );
  const navigateLine = useCallback(
    (line: number, context?: RequestContext) => {
      setCurrentLine(line);
      const targetPage = Math.floor((line - 1) / pageSize) + 1;
      if (targetPage !== page) return onLoadHistoryPage?.(targetPage, context);
      return undefined;
    },
    [onLoadHistoryPage, page, pageSize],
  );
  const search = useCallback(
    async (query: string, afterIndex: number, context?: RequestContext) => {
      if (!onSearchHistory) return undefined;
      const result = await onSearchHistory(query, afterIndex, context);
      return result === undefined ? undefined : result.rowIndex;
    },
    [onSearchHistory],
  );

  return { entries, rollout, currentLine, navigateLine, search };
}
function SqliteHistoryTimeline(props: SqliteHistoryTimelineProps) {
  const state = useHistoryTimeline(props);
  const timeline = {
    entries: state.entries,
    rollout: state.rollout,
    currentLine: state.currentLine,
    tabId: props.tabId,
    active: props.active,
    pageLoading: props.historyLoading,
    searchLoading: props.historySearchLoading,
    onNavigateLine: state.navigateLine,
    onSearch: props.onSearchHistory ? state.search : undefined,
    source: "sqlite" as const,
    recordTypes: SQLITE_ITEM_TYPES,
  };
  return props.detail ? (
    <SourceTimeline {...timeline} detail={props.detail} />
  ) : (
    <Timeline {...timeline} />
  );
}

function SourceHeading({
  source,
  title = source.database,
}: {
  source: SqliteSourceDto;
  title?: string;
}) {
  return (
    <>
      <div className="sqlite-source-heading">
        <strong>{title}</strong>
        <span className={source.available ? "source-ok" : "source-muted"}>
          {source.available ? "已读取" : "不可用"}
        </span>
      </div>
      {source.error && <p className="source-note">{source.error}</p>}
    </>
  );
}

function MetadataSource({
  source,
  history = false,
}: {
  source: SqliteSourceDto;
  history?: boolean;
}) {
  const tables = history
    ? source.tables?.filter((table) => table.table !== "thread_items")
    : source.tables;
  return (
    <article className="sqlite-source">
      <SourceHeading
        source={source}
        title={history ? "轮次记录" : source.database}
      />
      {tables?.map((table) => (
        <SqliteSessionInfo
          database={source.database}
          table={table}
          key={table.table}
        />
      ))}
    </article>
  );
}
function SessionSources({
  sessionSources,
  historySources,
}: {
  sessionSources: SqliteSourceDto[];
  historySources: SqliteSourceDto[];
}) {
  return (
    <section className="sqlite-session-info" aria-label="会话说明与轮次记录">
      <div className="timeline-label">
        <h2>会话说明与轮次记录</h2>
        <span>按会话 ID 关联 · 只读</span>
      </div>
      <div className="sqlite-sources">
        {sessionSources.map((source) => (
          <MetadataSource source={source} key={source.database} />
        ))}
        {historySources.map((source) => (
          <MetadataSource source={source} history key={source.database} />
        ))}
      </div>
    </section>
  );
}
function HistorySource({
  source,
  props,
}: {
  source: SqliteSourceDto;
  props: SqliteSupplementProps;
}) {
  return (
    <div className="sqlite-history-source">
      <SourceHeading source={source} />
      {props.detail &&
        !source.tables.some((table) => table.table === "thread_items") &&
        source.tables.some((table) => table.table === "thread_turns") && (
          <SqliteHistoryTimeline
            {...props}
            table={{ table: "thread_items", available: false, rows: [] }}
          />
        )}
      {source.tables
        ?.filter((table) => table.table === "thread_items")
        .map((table) => (
          <div key={table.table}>
            {table.reason && <p className="source-note">{table.reason}</p>}
            <SqliteHistoryTimeline {...props} table={table} />
          </div>
        ))}
    </div>
  );
}
export function SqliteSupplement(props: SqliteSupplementProps) {
  const { sources, active = true } = props;
  const historySources = (sources ?? []).filter(
    (source) => source.database === "thread_history_1.sqlite",
  );
  const sessionSources = (sources ?? [])
    .filter((source) => source.database !== "thread_history_1.sqlite")
    .sort((a, b) => sourceRank(a) - sourceRank(b));
  return (
    <section className="sqlite-section">
      <SessionSources
        sessionSources={sessionSources}
        historySources={historySources}
      />
      <section className="sqlite-conversation" aria-label="SQLite 历史对话">
        {historySources.map((source) => (
          <HistorySource
            key={source.database}
            source={source}
            props={{ ...props, active }}
          />
        ))}
        {!historySources.length && (
          <p className="source-note">没有 SQLite 历史对话来源</p>
        )}
      </section>
    </section>
  );
}

function sourceRank(source: SqliteSourceDto): number {
  if (source.database === "state_5.sqlite") return 0;
  if (source.database === "goals_1.sqlite") return 1;
  return 2;
}
