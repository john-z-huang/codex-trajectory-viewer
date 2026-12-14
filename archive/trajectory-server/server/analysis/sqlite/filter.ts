/**
 * 组合 SQLite JSON 分类与流式回退规则。
 */
import { SQLITE_ITEM_TYPES, recordFilterType } from "../conversation/index.js";
import { readJsonTopType } from "./json/index.js";
import { cell, bytesFor } from "./cell.js";
import { type SQLiteReadContext } from "./model.js";
import type { JsonRecord } from "../../types.js";
/**
 * 构造仅供 JSON1 无法分类时识别回退的表达式。
 */
export function jsonFallbackSql(columns: readonly string[]): string {
  return columns.includes("item_json")
    ? `CASE WHEN typeof("item_json") = 'text' THEN NOT json_valid("item_json") ELSE 0 END`
    : "0";
}
/**
 * 按最后顶层 type 及 item_type 回退确定历史分类。
 */
export function rowFilterType(
  { database: db, table, relation }: SQLiteReadContext,
  rowid: string,
  record: JsonRecord,
): string {
  const fallback = String(record.filter_type);
  if (!record.json_fallback || table !== "thread_items") return fallback;
  const value = cell({ db, table, relation, rowid, column: "item_json" });
  const parsed = readJsonTopType(
    (offset, length) =>
      bytesFor({ db, table, relation, rowid, column: "item_json" }, value, {
        offset,
        length,
      }),
    value.length,
  );
  return parsed.valid && parsed.type !== null
    ? recordFilterType(parsed.type, SQLITE_ITEM_TYPES)
    : fallback;
}
