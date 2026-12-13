import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { AppLogger } from "../logger.js";
import type { JsonRecord, Session } from "../types.js";
import type { SQLiteSnapshotOptions } from "../sqlite-snapshot.js";

export type SQLiteRow = Record<string, SQLOutputValue>;
export type SessionIdentity = Pick<Session, "sessionId"> & {
  threadId?: string;
};

export interface TableSnapshot {
  maxRowid: string;
  digest: string;
}

export interface DatabaseSnapshot {
  identity?: string;
  error?: string;
  tables: Record<string, TableSnapshot | null>;
}

export interface HistorySearchQuery {
  query: string;
  afterIndex: number;
}

export interface HistorySearchResult {
  rowIndex: number | null;
  page: number | null;
  totalRows: number;
}

export interface DatabaseTableResult {
  table: string;
  available: boolean;
  rows: JsonRecord[];
  turnMessages?: {
    firstUserItem: JsonRecord | null;
    finalAgentItem: JsonRecord | null;
  }[];
  reason?: string;
  pagination?: {
    page: number;
    pageSize: number;
    totalRows: number;
    hasMore: boolean;
  };
}

export interface DatabaseReadResult {
  childThreadIds?: string[];
  available: boolean;
  tables: DatabaseTableResult[];
  error?: string;
  search?: HistorySearchResult;
}

export type SupplementSource = { database: string } & DatabaseReadResult;
export interface SnapshotResult {
  supplement: SupplementSource[];
  supplementRevision: string;
}

export interface SupplementOptions {
  includeChildren?: boolean;
  historyPage?: number;
  revision?: string;
  historySearch?: HistorySearchQuery;
}

export interface SupplementRequest extends SupplementOptions {
  sqliteHome: string;
  session: SessionIdentity;
  logger?: AppLogger;
  snapshotOptions: SQLiteSnapshotOptions;
}

export interface TurnRelation {
  id: string;
  thread: string;
  rowid: string;
  maxRowid: string;
}

export interface TableReadState {
  wantedIds: string[];
  historyPage: number;
  snapshot?: { state: DatabaseSnapshot; expected: boolean };
  search?: HistorySearchQuery;
  turnIds: Set<string>;
  turnRelation?: TurnRelation;
}

export interface TableSchema {
  rows: SQLiteRow[];
  columns: string[];
  threadColumn?: string;
  idColumn?: string;
  parentColumn?: string;
  rowid?: string;
}

export interface TableReadContext {
  database: DatabaseSync;
  table: string;
  schema: TableSchema;
  state: TableReadState;
}

export interface RelationQuery {
  clauses: string[];
  values: SQLInputValue[];
}

export interface DatabaseReadOptions {
  includeChildren?: boolean;
  tableNames: readonly string[];
  wantedIds: string[];
  historyPage: number;
  snapshot?: TableReadState["snapshot"];
  search?: HistorySearchQuery;
  databaseName: string;
  logger?: AppLogger;
}
