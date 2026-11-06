/**
 * 搜索历史原始字段并签发命中行的直接读取游标。
 */
import type { JsonRecord } from "../../types.js";
import { AnalysisError } from "../protocol.js";
import {
  ALL_SQLITE_FILTER_SIGNATURE,
  sqliteFilterTypeSql,
  type TypeFilters,
} from "../conversation/index.js";
import { quote, rowOrder, type SQLiteReadContext } from "./model.js";
import { jsonFallbackSql, rowFilterType } from "./filter.js";
import { versionBinding } from "./cursor.js";

export interface HistorySearchOptions {
  query: string;
  afterIndex: number;
  filters?: TypeFilters;
}
const SCAN_LIMIT = 500;
/**
 * 签发可直接读取搜索命中行的游标。
 */
function readCursor(
  context: SQLiteReadContext,
  options: HistorySearchOptions,
  rowIndex: number,
) {
  return context.tokens.sign({
    k: "sql-page",
    ...versionBinding(context),
    i: rowIndex - 1,
    c: 0,
    f: options.filters?.signature ?? ALL_SQLITE_FILTER_SIGNATURE,
  });
}
/**
 * 构造固定字段的字面搜索条件和稳定行序。
 */
function searchParts(context: SQLiteReadContext, query: string) {
  const { relation, state } = context;
  const clauses = relation.columns.map(
    (name) =>
      `(typeof(${quote(name)}) = 'text' AND instr(${quote(name)}, ?) > 0)`,
  );
  return {
    clauses: clauses.join(" OR "),
    order: rowOrder(relation),
    filter: sqliteFilterTypeSql(relation.columns),
    fallback: jsonFallbackSql(relation.columns),
    parameters: [
      ...relation.columns.map(() => query),
      ...relation.values,
      BigInt(state.max),
    ],
  };
}
/**
 * 在受限历史范围内组合正文匹配与分类。
 */
function scanMatches(
  context: SQLiteReadContext,
  options: HistorySearchOptions,
  records: Iterable<JsonRecord>,
) {
  let scanned = 0,
    rowIndex: number | null = null,
    filterType: string | undefined;
  for (const record of records) {
    scanned += 1;
    if (!record.matched) continue;
    const type = rowFilterType(context, String(record.rid), record);
    if (options.filters?.effective.has(type)) {
      rowIndex = options.afterIndex + scanned;
      filterType = type;
      break;
    }
  }
  return { scanned, rowIndex, filterType };
}
/**
 * 搜索受限原行窗口并返回下一恢复序号。
 */
function filteredSearch(
  context: SQLiteReadContext,
  options: HistorySearchOptions,
) {
  const { database: db, relation, totalRows } = context;
  const parts = searchParts(context, options.query);
  const end = Math.min(totalRows, options.afterIndex + SCAN_LIMIT);
  const statement = db.prepare(
    `SELECT ${quote(relation.rowid)} AS rid, (${parts.clauses}) AS matched, ${parts.filter} AS filter_type, ${parts.fallback} AS json_fallback FROM thread_items WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? ORDER BY ${parts.order} LIMIT ? OFFSET ?`,
  );
  statement.setReadBigInts(true);
  const { scanned, rowIndex, filterType } = scanMatches(
    context,
    options,
    statement.iterate(
      ...parts.parameters,
      end - options.afterIndex,
      options.afterIndex,
    ),
  );
  const nextAfterIndex = options.afterIndex + scanned;
  return {
    source: "sqlite" as const,
    table: "thread_items" as const,
    revision: context.revision,
    rowIndex,
    totalRows,
    done: nextAfterIndex >= totalRows,
    nextAfterIndex,
    ...(filterType ? { filterType } : {}),
    ...(rowIndex !== null
      ? { readCursor: readCursor(context, options, rowIndex) }
      : {}),
    filters: options.filters!.metadata,
    scan: {
      scanned,
      scanLimit: SCAN_LIMIT,
      scanLimited: scanned >= SCAN_LIMIT && nextAfterIndex < totalRows,
    },
  };
}
/**
 * 查找当前版本的下一历史匹配且不回绕。
 */
function unfilteredSearch(
  context: SQLiteReadContext,
  options: HistorySearchOptions,
) {
  const { database: db, relation, totalRows } = context;
  const parts = searchParts(context, options.query);
  const statement = db.prepare(
    `SELECT idx, rid, filter_type, json_fallback FROM (SELECT ROW_NUMBER() OVER (ORDER BY ${parts.order}) AS idx, ${quote(relation.rowid)} AS rid, (${parts.clauses}) AS matched, ${parts.filter} AS filter_type, ${parts.fallback} AS json_fallback FROM thread_items WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ?) WHERE idx > ? AND matched LIMIT 1`,
  );
  statement.setReadBigInts(true);
  const found = statement.get(...parts.parameters, options.afterIndex);
  const rowIndex = found ? Number(found.idx) : null;
  return {
    source: "sqlite" as const,
    table: "thread_items" as const,
    revision: context.revision,
    rowIndex,
    totalRows,
    done: rowIndex === null || rowIndex >= totalRows,
    ...(rowIndex !== null
      ? { readCursor: readCursor(context, options, rowIndex) }
      : {}),
    ...(found
      ? { filterType: rowFilterType(context, String(found.rid), found) }
      : {}),
  };
}
/**
 * 在版本边界内选择普通或筛选历史搜索。
 */
export function searchSQLiteHistory(
  context: SQLiteReadContext,
  options: HistorySearchOptions,
) {
  if (options.afterIndex > context.totalRows)
    throw new AnalysisError(400, "invalid_input", "afterIndex 超出历史范围。");
  if (options.filters) return filteredSearch(context, options);
  return unfilteredSearch(context, options);
}
