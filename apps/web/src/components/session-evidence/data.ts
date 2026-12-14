import type {
  LegacyRolloutEntry,
  TimelineDisplayFields,
} from "../../types/timeline.ts";
import type {
  RolloutPageDto,
  SessionMetadataDto,
  SqliteSourceDto,
  SqliteTableDto,
  SqlitePaginationDto,
  AgentHistoryGrant,
} from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { projectRolloutLines } from "../../lib/rollout.ts";

export interface EvidenceData {
  sessionId: string;
  threadId: string;
  revision?: string | number;
  supplementRevision?: string;
  entries: TimelineDisplayFields[];
  agentHistory: AgentHistoryGrant[];
  sources: SqliteSourceDto[];
  loadedLines: number;
  recheckLastLine?: boolean;
  totalLines: number;
  rolloutComplete: boolean;
  historyComplete: boolean;
  nextHistoryPage: number;
  loading: boolean;
  error: string | null;
  sourceErrors?: { jsonl?: string; sqlite?: string };
}

function historyTables(sources: readonly SqliteSourceDto[]) {
  return (
    sources
      .find((source) => source.database === "thread_history_1.sqlite")
      ?.tables.filter((table) =>
        ["thread_turns", "thread_items"].includes(table.table),
      ) ?? []
  );
}

function initialHistoryTable(table: SqliteTableDto): SqliteTableDto {
  if (!table.pagination) return table;
  if (table.pagination.page === 1) return table;
  // 详情面板可能已翻至任意页，整合视图始终从历史第一页开始累计。
  return {
    ...table,
    rows: [],
    turnMessages: undefined,
    pagination: { ...table.pagination, page: 0, hasMore: true },
  };
}

export type EvidenceDetail = Pick<
  SessionMetadataDto,
  | "id"
  | "threadId"
  | "sessionId"
  | "supplement"
  | "supplementRevision"
  | "agentHistory"
>;
export function initialEvidenceData(
  detail: EvidenceDetail,
  rollout?: TimelineProps["rollout"],
): EvidenceData {
  const sources = detail.supplement.map((source) => ({
    ...source,
    tables: source.tables.map(initialHistoryTable),
  }));
  const history = historyTables(sources);
  const totalLines = rollout?.totalLines ?? 0;
  return {
    sessionId: detail.id,
    threadId: detail.threadId ?? detail.sessionId,
    revision: rollout?.revision,
    supplementRevision: detail.supplementRevision,
    entries: [],
    agentHistory: detail.agentHistory ?? [],
    sources,
    loadedLines: 0,
    totalLines,
    rolloutComplete: totalLines === 0,
    historyComplete: !history.some((t) => t.pagination?.hasMore),
    nextHistoryPage: history.some((t) => t.pagination?.page === 0) ? 1 : 2,
    loading: false,
    error: null,
  };
}

export function appendRolloutPage(
  current: EvidenceData,
  page: RolloutPageDto,
  session: string | { id: string; projectOnly: true },
): EvidenceData {
  const projected = projectRolloutLines(page.lines, {
    revision: page.rollout.revision,
    sessionId: typeof session === "string" ? session : session.id,
  });
  const entries =
    typeof session !== "string"
      ? projected
      : projected.map((entry, index): LegacyRolloutEntry => {
          const raw = page.lines[index]?.raw ?? "";
          const safe = !entry.projectionLimited && !entry.oversized;
          return {
            ...entry,
            originalLocator: undefined,
            raw: safe ? raw : "",
            record: safeRecord(raw, safe),
          };
        });
  const previous = current.recheckLastLine
    ? current.entries.slice(0, -1)
    : current.entries;
  const loadedLines = page.rollout.endLine;
  return {
    ...current,
    entries: [...previous, ...entries],
    recheckLastLine: false,
    loadedLines,
    totalLines: page.rollout.totalLines,
    rolloutComplete: loadedLines >= page.rollout.totalLines,
  };
}

function safeRecord(raw: string, safe: boolean): unknown {
  if (!safe || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function validHistoryPage(page: SqliteTableDto, previous: SqlitePaginationDto) {
  if (!page.pagination) return false;
  const { pageSize, totalRows, hasMore } = page.pagination;
  const offset = (page.pagination.page - 1) * pageSize;
  const expected = Math.min(pageSize, totalRows - offset);
  const more = offset + expected < totalRows;
  return (
    totalRows === previous.totalRows &&
    pageSize === previous.pageSize &&
    page.rows.length === expected &&
    hasMore === more
  );
}
export function appendHistoryPage(
  current: EvidenceData,
  sources: readonly SqliteSourceDto[],
): EvidenceData {
  const next = historyTables(sources);
  const merged = current.sources.map((source) => ({
    ...source,
    tables: source.tables.map((table) => {
      if (source.database !== "thread_history_1.sqlite") return table;
      if (!table.pagination?.hasMore) return table;
      const page = next.find((t) => t.table === table.table);
      if (
        !page?.available ||
        page.pagination?.page !== current.nextHistoryPage ||
        !validHistoryPage(page, table.pagination)
      )
        throw new Error("SQLite 历史分页位置或版本不匹配，请刷新会话。");
      return {
        ...page,
        turnMessages: undefined,
        pagination: { ...page.pagination, page: 1 },
        rows: [...table.rows, ...page.rows],
      };
    }),
  }));
  return {
    ...current,
    sources: merged,
    historyComplete: !historyTables(merged).some((t) => t.pagination?.hasMore),
    nextHistoryPage: current.nextHistoryPage + 1,
  };
}
