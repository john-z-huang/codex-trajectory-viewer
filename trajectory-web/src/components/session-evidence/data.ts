import type { LegacyRolloutEntry } from "../../types/timeline.ts";
import type {
  RolloutPageDto,
  SessionMetadataDto,
  SqliteSourceDto,
  SqliteTableDto,
} from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { projectRolloutLines } from "../../lib/rollout.ts";

export interface EvidenceData {
  sessionId: string;
  threadId: string;
  revision?: string | number;
  supplementRevision?: string;
  entries: LegacyRolloutEntry[];
  sources: SqliteSourceDto[];
  loadedLines: number;
  totalLines: number;
  rolloutComplete: boolean;
  historyComplete: boolean;
  nextHistoryPage: number;
  loading: boolean;
  error: string | null;
}

function historyTable(sources: readonly SqliteSourceDto[]) {
  return sources
    .find((source) => source.database === "thread_history_1.sqlite")
    ?.tables.find((table) => table.table === "thread_items");
}

function initialHistoryTable(table: SqliteTableDto): SqliteTableDto {
  if (table.table !== "thread_items" || !table.pagination) return table;
  if (table.pagination.page === 1) return table;
  // 详情面板可能已翻至任意页，整合视图始终从历史第一页开始累计。
  return {
    ...table,
    rows: [],
    pagination: { ...table.pagination, page: 0, hasMore: true },
  };
}

export function initialEvidenceData(
  detail: SessionMetadataDto,
  rollout?: TimelineProps["rollout"],
): EvidenceData {
  const sources = detail.supplement.map((source) => ({
    ...source,
    tables: source.tables.map(initialHistoryTable),
  }));
  const history = historyTable(sources);
  const totalLines = rollout?.totalLines ?? 0;
  return {
    sessionId: detail.id,
    threadId: detail.threadId ?? detail.sessionId,
    revision: rollout?.revision,
    supplementRevision: detail.supplementRevision,
    entries: [],
    sources,
    loadedLines: 0,
    totalLines,
    rolloutComplete: totalLines === 0,
    historyComplete: !history?.pagination?.hasMore,
    nextHistoryPage: (history?.pagination?.page ?? 1) + 1,
    loading: false,
    error: null,
  };
}

export function appendRolloutPage(
  current: EvidenceData,
  page: RolloutPageDto,
  sessionId: string,
): EvidenceData {
  const projected = projectRolloutLines(page.lines, {
    revision: page.rollout.revision,
    sessionId,
  });
  const entries = projected.map((entry, index): LegacyRolloutEntry => {
    const raw = page.lines[index]?.raw ?? "";
    const safe = !entry.projectionLimited && !entry.oversized;
    return {
      ...entry,
      originalLocator: undefined,
      raw: safe ? raw : "",
      record: safeRecord(raw, safe),
    };
  });
  const loadedLines = Math.max(current.loadedLines, page.rollout.endLine);
  return {
    ...current,
    entries: [...current.entries, ...entries],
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

export function appendHistoryPage(
  current: EvidenceData,
  sources: readonly SqliteSourceDto[],
): EvidenceData {
  const next = historyTable(sources);
  if (!next)
    throw new Error("SQLite 历史响应缺少 thread_items，当前内容保持不变。");
  if (next.pagination && next.pagination.page !== current.nextHistoryPage)
    throw new Error("SQLite 历史分页位置不匹配，请刷新会话。");
  const merged = current.sources.map((source) => ({
    ...source,
    tables: source.tables.map((table) => {
      if (source.database !== "thread_history_1.sqlite") return table;
      if (table.table !== "thread_items") return table;
      return {
        ...next,
        pagination: next.pagination && { ...next.pagination, page: 1 },
        rows: [...table.rows, ...next.rows],
      };
    }),
  }));
  return {
    ...current,
    sources: merged,
    historyComplete: !next.pagination?.hasMore,
    nextHistoryPage: (next.pagination?.page ?? current.nextHistoryPage) + 1,
  };
}
