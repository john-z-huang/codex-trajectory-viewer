/**
 * 定义固定 SQLite 来源、读取上下文和安全错误。
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { AnalysisTokens } from "../protocol.js";
import { AnalysisError } from "../protocol.js";
import type { Session } from "../../types.js";

export const ANALYSIS_TABLES = Object.freeze({
  threads: "state_5.sqlite",
  thread_turns: "thread_history_1.sqlite",
  thread_items: "thread_history_1.sqlite",
  thread_goals: "goals_1.sqlite",
});

export type AnalysisTable = keyof typeof ANALYSIS_TABLES;

export type CellType = "text" | "integer" | "real" | "blob" | "null";

export interface TableState {
  max: string;
  hash: string;
  schema: string;
  turn?: TableState;
}

export interface Relation {
  columns: string[];
  rowid: string;
  where: string;
  values: SQLInputValue[];
  schema: string;
  turn?: TableState;
}

export interface Snapshot {
  database: DatabaseSync;
  relation: Relation;
  state: TableState;
  totalRows: number;
}

export interface Field {
  name: string;
  type: CellType;
  byteLength: number;
  value: string | number | null;
  encoding?: "utf-8" | "base64";
  truncated: boolean;
}

export interface Cell {
  type: CellType;
  length: number;
  scalar?: string | number | null;
  bytes?: Buffer;
}

export const CHUNK = 16 * 1024;

/**
 * 引用已允许的标识符，保留名称中的转义字符。
 */
export const quote = (name: string): string =>
  `"${name.replaceAll('"', '""')}"`;

/**
 * 构造来源版本过期错误，提示重新读取概览。
 */
export const stale = (): AnalysisError =>
  new AnalysisError(
    409,
    "stale_revision",
    "SQLite 来源已更改，请重新获取会话概览。",
  );

/**
 * 构造固定来源不可用的降级错误。
 */
export const unavailable = (): AnalysisError =>
  new AnalysisError(
    503,
    "source_unavailable",
    "SQLite 数据源缺失或 schema 不支持此会话关联。",
  );
export interface SQLiteScope {
  session: Session;
  table: AnalysisTable;
  revision?: string;
}
export interface SQLiteReadContext extends Snapshot {
  session: Session;
  table: AnalysisTable;
  revision: string;
  tokens: AnalysisTokens;
}
export interface ColumnAddress {
  db: DatabaseSync;
  table: AnalysisTable;
  relation: Relation;
  rowid: string;
  column: string;
}

export interface SQLiteVersionScope extends SQLiteScope {
  revision: string;
}
/**
 * 按可用 ordinal 与 rowid 保持稳定历史顺序。
 */
export const rowOrder = (relation: Relation) =>
  relation.columns.includes("rollout_ordinal")
    ? `${quote("rollout_ordinal")}, ${quote(relation.rowid)}`
    : quote(relation.rowid);
