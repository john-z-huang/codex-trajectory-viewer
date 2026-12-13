/**
 * SQLite 补充来源的兼容入口；内部实现仅查询固定三库的私有只读快照。
 */
import type { JsonRecord, Session } from "./types.js";
import type { AppLogger, LoggerContext } from "./logger.js";
import type { SQLiteSnapshotOptions } from "./sqlite-snapshot.js";
import type {
  DatabaseReadResult,
  HistorySearchQuery,
  HistorySearchResult,
  SnapshotResult,
} from "./sqlite-reader/model.js";
import {
  readSupplement,
  readSupplementSnapshot,
  searchHistory,
} from "./sqlite-reader/supplement.js";
import { readSummaries } from "./sqlite-reader/summaries.js";

export { SupplementRevisionError } from "./sqlite-reader/revision.js";

export async function readSessionSupplementSnapshot(
  sqliteHome: string,
  session: Pick<Session, "sessionId"> & { threadId?: string },
  {
    historyPage = 1,
    includeChildren,
    revision,
    historySearch,
  }: {
    historyPage?: number;
    includeChildren?: boolean;
    revision?: string;
    historySearch?: HistorySearchQuery;
  } = {},
  logger?: AppLogger,
  context?: LoggerContext,
  snapshotOptions: SQLiteSnapshotOptions = {
    codexHome: sqliteHome,
    sqliteHome,
  },
): Promise<SnapshotResult> {
  void context;
  return readSupplementSnapshot({
    sqliteHome,
    session,
    historyPage,
    includeChildren,
    revision,
    historySearch,
    logger,
    snapshotOptions,
  });
}

export async function searchSessionHistory(
  sqliteHome: string,
  session: Pick<Session, "sessionId"> & { threadId?: string },
  revision: string,
  query: string,
  afterIndex = 0,
  logger?: AppLogger,
  context?: LoggerContext,
  snapshotOptions: SQLiteSnapshotOptions = {
    codexHome: sqliteHome,
    sqliteHome,
  },
): Promise<HistorySearchResult> {
  void context;
  return searchHistory(
    { sqliteHome, session, revision, logger, snapshotOptions },
    query,
    afterIndex,
  );
}

export async function readThreadSummaries(
  sqliteHome: string,
  sessions: Session[],
  logger?: AppLogger,
  context?: LoggerContext,
  snapshotOptions: SQLiteSnapshotOptions = {
    codexHome: sqliteHome,
    sqliteHome,
  },
): Promise<Map<string, JsonRecord>> {
  void context;
  return readSummaries(sessions, { logger, snapshotOptions });
}

export async function readSessionSupplement(
  sqliteHome: string,
  session: Pick<Session, "sessionId"> & { threadId?: string },
  { historyPage = 1 }: { historyPage?: number } = {},
  logger?: AppLogger,
  context?: LoggerContext,
  snapshotOptions: SQLiteSnapshotOptions = {
    codexHome: sqliteHome,
    sqliteHome,
  },
): Promise<Array<{ database: string } & DatabaseReadResult>> {
  void context;
  return readSupplement({
    sqliteHome,
    session,
    historyPage,
    logger,
    snapshotOptions,
  });
}
