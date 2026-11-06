/**
 * 校验字段引用与字节偏移并分块返回完整值。
 */
import {
  AnalysisError,
  budgetError,
  jsonBytes,
  utf8Prefix,
  type AnalysisTokens,
} from "../protocol.js";
import {
  ANALYSIS_TABLES,
  CHUNK,
  quote,
  type Cell,
  type ColumnAddress,
  type SQLiteReadContext,
  type SQLiteVersionScope,
} from "./model.js";
import { cell, bytesFor } from "./cell.js";
import { readPosition } from "./cursor.js";

export interface SQLiteValueOptions {
  rowRef: string;
  column: string;
  offset: number;
  maxBytes: number;
}

/**
 * 校验字段行引用的会话、表和版本绑定。
 */
export function valueRowid(
  tokens: AnalysisTokens,
  scope: SQLiteVersionScope,
  rowRef: string,
): string {
  const position = readPosition(tokens, scope, {
    token: rowRef,
    kind: "sql-row",
  });
  if (typeof position.r !== "string" || !/^-?[0-9]+$/.test(position.r))
    throw new AnalysisError(400, "invalid_cursor", "行引用无效。");
  return position.r;
}

/**
 * 确认列与记录仍属于当前允许的读取范围。
 */
function fieldAddress(
  context: SQLiteReadContext,
  options: SQLiteValueOptions,
  rowid: string,
): ColumnAddress {
  const { database: db, relation, state, table } = context;
  if (!relation.columns.includes(options.column))
    throw new AnalysisError(400, "invalid_input", "列名不在当前表 schema 中。");
  const row = db
    .prepare(
      `SELECT 1 AS found FROM ${quote(table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? AND ${quote(relation.rowid)} = ?`,
    )
    .get(...relation.values, BigInt(state.max), BigInt(rowid));
  if (!row)
    throw new AnalysisError(404, "not_found", "当前会话表中未找到此行。");
  return { db, table, relation, rowid, column: options.column };
}

/**
 * 检查原始字节偏移及 UTF-8 字符边界。
 */
function validateOffset(
  address: ColumnAddress,
  value: Cell,
  offset: number,
): void {
  if (offset > value.length)
    throw new AnalysisError(400, "invalid_input", "offset 超出字段范围。");
  if (value.type !== "text" || offset <= 0 || offset >= value.length) return;
  const first = bytesFor(address, value, { offset, length: 1 })[0];
  if ((first & 0xc0) === 0x80)
    throw new AnalysisError(
      400,
      "invalid_input",
      "offset 必须落在 UTF-8 字符边界。",
    );
}

interface ChunkSource {
  context: SQLiteReadContext;
  options: SQLiteValueOptions;
  value: Cell;
  bytes: Buffer;
}
/**
 * 组装带类型、编码和原始字节位置的字段片段。
 */
function valueBody(
  { context, options, value, bytes }: ChunkSource,
  length: number,
) {
  const safe =
    value.type === "text"
      ? utf8Prefix(bytes, length)
      : bytes.subarray(0, length);
  const encoding =
    value.type === "blob" ? ("base64" as const) : ("utf-8" as const);
  return {
    source: "sqlite" as const,
    database: ANALYSIS_TABLES[context.table],
    table: context.table,
    revision: context.revision,
    rowRef: options.rowRef,
    column: options.column,
    type: value.type,
    encoding,
    byteLength: value.length,
    offset: options.offset,
    nextOffset: options.offset + safe.length,
    done: options.offset + safe.length >= value.length,
    chunk: safe.toString(encoding === "base64" ? "base64" : "utf8"),
  };
}

/**
 * 按响应预算分块读取完整字段值。
 */
export function readSQLiteValue(
  context: SQLiteReadContext,
  options: SQLiteValueOptions,
  rowid: string,
) {
  const address = fieldAddress(context, options, rowid);
  const value = cell(address);
  validateOffset(address, value, options.offset);
  const bytes = bytesFor(address, value, {
    offset: options.offset,
    length: Math.min(CHUNK + 4, value.length - options.offset),
  });
  const source = { context, options, value, bytes };
  let low = 0,
    high = Math.min(CHUNK, bytes.length);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (jsonBytes(valueBody(source, middle)) <= options.maxBytes) low = middle;
    else high = middle - 1;
  }
  const result = valueBody(source, low);
  if (
    jsonBytes(result) > options.maxBytes ||
    (!result.done && result.nextOffset === options.offset)
  )
    throw budgetError();
  return result;
}
