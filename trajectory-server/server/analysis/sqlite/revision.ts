/**
 * 计算原始行边界与完整字段摘要以校验 SQLite 版本。
 */
import { createHash, type Hash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isJsonRecord } from "../../types.js";
import {
  quote,
  stale,
  CHUNK,
  type Relation,
  type AnalysisTable,
  type TableState,
  type ColumnAddress,
} from "./model.js";
import { cell, bytesFor } from "./cell.js";
interface RevisionScope {
  db: DatabaseSync;
  table: AnalysisTable;
  relation: Relation;
}
/**
 * 冻结会话原有行的 rowid 上界。
 */
function maximumRowid(
  { db, table, relation }: RevisionScope,
  previous?: TableState,
): string {
  const statement = db.prepare(
    `SELECT COALESCE(MAX(${quote(relation.rowid)}), 0) AS maximum FROM ${quote(table)} WHERE ${relation.where}`,
  );
  statement.setReadBigInts(true);
  return (
    previous?.max ?? String(statement.get(...relation.values)?.maximum ?? 0)
  );
}
/**
 * 按类型和完整值字节更新字段摘要。
 */
function hashCell(hash: Hash, address: ColumnAddress): void {
  const value = cell(address);
  hash.update(JSON.stringify([address.column, value.type, value.length]));
  if (value.type === "real" && typeof value.scalar === "number") {
    const exact = Buffer.alloc(8);
    exact.writeDoubleBE(value.scalar);
    hash.update(exact);
  } else {
    for (let offset = 0; offset < value.length; offset += CHUNK)
      hash.update(bytesFor(address, value, { offset, length: CHUNK }));
  }
  hash.update("\n");
}
/**
 * 按稳定列序计算原始行的完整摘要。
 */
function hashRow(hash: Hash, scope: RevisionScope, rowid: string): void {
  hash.update(JSON.stringify([rowid]));
  for (const column of scope.relation.columns)
    hashCell(hash, { ...scope, rowid, column });
}
/**
 * 校验原始行边界与完整摘要，拒绝旧范围改写。
 */
export function fingerprint(
  scope: RevisionScope,
  previous?: TableState,
): TableState {
  const { db, table, relation } = scope;
  if (previous && previous.schema !== relation.schema) throw stale();
  const max = maximumRowid(scope, previous);
  const hash = createHash("sha256").update(relation.schema);
  if (relation.turn) hash.update(JSON.stringify(relation.turn));
  const rows = db.prepare(
    `SELECT ${quote(relation.rowid)} AS rid FROM ${quote(table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? ORDER BY ${quote(relation.rowid)}`,
  );
  rows.setReadBigInts(true);
  for (const row of rows.iterate(...relation.values, BigInt(max)))
    hashRow(hash, scope, String(row.rid));
  const state = {
    max,
    schema: relation.schema,
    hash: hash.digest("base64url"),
    ...(relation.turn ? { turn: relation.turn } : {}),
  };
  if (previous && state.hash !== previous.hash) throw stale();
  return state;
}
/**
 * 校验版本中携带的表边界和摘要结构。
 */
export function tableState(value: unknown): TableState {
  if (
    !isJsonRecord(value) ||
    typeof value.max !== "string" ||
    !/^-?[0-9]+$/.test(value.max) ||
    typeof value.hash !== "string" ||
    typeof value.schema !== "string"
  )
    throw stale();
  return {
    max: value.max,
    hash: value.hash,
    schema: value.schema,
    ...(value.turn ? { turn: tableState(value.turn) } : {}),
  };
}
