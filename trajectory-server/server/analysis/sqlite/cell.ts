/**
 * 读取 SQLite 字段类型、精确标量与有界字节片段。
 */
import {
  quote,
  stale,
  unavailable,
  type Cell,
  type CellType,
  type ColumnAddress,
} from "./model.js";

/**
 * 读取精确标量并保留 SQLite 数值类型。
 */
function scalarValue(value: unknown): string | number {
  if (typeof value === "bigint") {
    if (
      value > BigInt(Number.MAX_SAFE_INTEGER) ||
      value < BigInt(Number.MIN_SAFE_INTEGER)
    )
      return String(value);
    return Number(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return String(value);
}
/**
 * 构造无需完整字节加载的标量字段表示。
 */
function scalarCell(address: ColumnAddress, type: "integer" | "real"): Cell {
  const { db, table, relation, rowid, column } = address;
  const statement = db.prepare(
    `SELECT ${quote(column)} AS value FROM ${quote(table)} WHERE ${quote(relation.rowid)} = ?`,
  );
  statement.setReadBigInts(true);
  const scalar = scalarValue(statement.get(BigInt(rowid))?.value);
  const bytes = Buffer.from(String(scalar));
  return { type, length: bytes.length, scalar, bytes };
}
/**
 * 校验 SQLite 字段类型与报告长度。
 */
function cellType(kind: unknown): CellType {
  if (
    kind === "text" ||
    kind === "integer" ||
    kind === "real" ||
    kind === "blob" ||
    kind === "null"
  )
    return kind;
  throw unavailable();
}
/**
 * 读取指定字段的类型和长度信息。
 */
export function cell(address: ColumnAddress): Cell {
  const { db, table, relation, rowid, column } = address;
  const result = db
    .prepare(
      `SELECT typeof(${quote(column)}) AS kind, length(CAST(${quote(column)} AS BLOB)) AS bytes FROM ${quote(table)} WHERE ${quote(relation.rowid)} = ?`,
    )
    .get(BigInt(rowid));
  if (!result) throw stale();
  const type = cellType(result.kind);
  if (type === "null")
    return { type, length: 0, scalar: null, bytes: Buffer.alloc(0) };
  if (type === "integer" || type === "real") return scalarCell(address, type);
  const length = Number(result.bytes);
  if (!Number.isSafeInteger(length) || length < 0) throw unavailable();
  return { type, length };
}

/**
 * 按原始字节范围读取字段片段。
 */
export function bytesFor(
  { db, table, relation, rowid, column }: ColumnAddress,
  value: Cell,
  { offset, length }: { offset: number; length: number },
): Buffer {
  if (value.length === 0 || length === 0) return Buffer.alloc(0);
  if (value.bytes) return value.bytes.subarray(offset, offset + length);
  const result = db
    .prepare(
      `SELECT substr(CAST(${quote(column)} AS BLOB), ?, ?) AS chunk FROM ${quote(table)} WHERE ${quote(relation.rowid)} = ?`,
    )
    .get(offset + 1, length, BigInt(rowid))?.chunk;
  if (!(result instanceof Uint8Array)) throw stale();
  return Buffer.from(result);
}
