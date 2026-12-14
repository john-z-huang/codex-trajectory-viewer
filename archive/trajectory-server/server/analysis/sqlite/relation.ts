/**
 * 校验允许表的 schema 并建立会话关联条件。
 */
import type { DatabaseSync } from "node:sqlite";
import { digest } from "../protocol.js";
import {
  quote,
  unavailable,
  type AnalysisTable,
  type Relation,
  type TableState,
} from "./model.js";
import { fingerprint } from "./revision.js";

/**
 * 验证固定表结构和可用于稳定定位的 rowid。
 */
export function schemaFor(db: DatabaseSync, table: AnalysisTable) {
  const exists = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  if (!exists || /WITHOUT\s+ROWID/i.test(String(exists.sql)))
    throw unavailable();
  const schema = db.prepare(`PRAGMA table_info(${quote(table)})`).all();
  const columns = schema.map((column) => String(column.name));
  const rowid = ["rowid", "_rowid_", "oid"].find(
    (name) => !columns.some((column) => column.toLowerCase() === name),
  );
  if (!rowid || !columns.length) throw unavailable();
  return {
    columns,
    rowid,
    schema: digest(JSON.stringify(schema) + String(exists.sql)),
  };
}
/**
 * 按已发现会话身份建立参数化表关联。
 */
export function relationFor(
  { db, table, ids }: { db: DatabaseSync; table: AnalysisTable; ids: string[] },
  previous?: TableState,
): Relation {
  const info = schemaFor(db, table);
  const thread =
    info.columns.find((name) =>
      [
        "thread_id",
        "threadId",
        "thread_id_str",
        "thread_uuid",
        "session_id",
      ].includes(name),
    ) ??
    (table === "threads"
      ? info.columns.find((name) => name === "id")
      : undefined);
  if (thread)
    return {
      ...info,
      where: `${quote(thread)} IN (${ids.map(() => "?").join(",")})`,
      values: ids,
    };
  const parent =
    table === "thread_items"
      ? info.columns.find((name) =>
          ["turn_id", "thread_turn_id"].includes(name),
        )
      : undefined;
  if (!parent) throw unavailable();
  const turns = relationFor({ db, table: "thread_turns", ids });
  const turnId = turns.columns.find((name) => ["turn_id", "id"].includes(name));
  if (!turnId) throw unavailable();
  const turn = fingerprint(
    { db, table: "thread_turns", relation: turns },
    previous?.turn,
  );
  return {
    ...info,
    where: `${quote(parent)} IN (SELECT ${quote(turnId)} FROM thread_turns WHERE (${turns.where}) AND ${quote(turns.rowid)} <= ?)`,
    values: [...turns.values, BigInt(turn.max)],
    turn,
  };
}
