import type { DatabaseSync } from "node:sqlite";
import { ID_KEYS, THREAD_KEYS, quoteIdentifier } from "./catalog.js";
import type {
  RelationQuery,
  TableReadContext,
  TableSchema,
  TurnRelation,
} from "./model.js";

export function readTableSchema(
  database: DatabaseSync,
  table: string,
): TableSchema {
  const rows = database
    .prepare(`PRAGMA table_info(${quoteIdentifier(table)})`)
    .all();
  const columns = rows.map((row) => String(row.name));
  const threadColumn =
    columns.find((column) => THREAD_KEYS.includes(column)) ??
    (table === "threads"
      ? columns.find((column) => column === "id")
      : undefined);
  const idColumn =
    table === "thread_turns"
      ? columns.find((column) => ["turn_id", "id"].includes(column))
      : columns.find((column) => ID_KEYS.includes(column));
  const parentColumn =
    table === "thread_items"
      ? columns.find((column) => ["turn_id", "thread_turn_id"].includes(column))
      : undefined;
  return {
    rows,
    columns,
    threadColumn,
    idColumn,
    parentColumn,
    rowid: ["rowid", "_rowid_", "oid"].find((name) => !columns.includes(name)),
  };
}

function idPredicate(column: string, ids: string[]): string {
  return `${quoteIdentifier(column)} IN (${ids.map(() => "?").join(",")})`;
}

function turnPredicate(
  parent: string,
  relation: TurnRelation,
  ids: string[],
): string {
  return `${quoteIdentifier(parent)} IN (SELECT ${quoteIdentifier(relation.id)} FROM thread_turns WHERE ${idPredicate(relation.thread, ids)} AND ${quoteIdentifier(relation.rowid)} <= ?)`;
}

function relateParent(context: TableReadContext, query: RelationQuery): void {
  const { parentColumn } = context.schema;
  const { snapshot, turnRelation, wantedIds, turnIds } = context.state;
  if (!parentColumn) return;
  if (snapshot && turnRelation) {
    query.clauses.push(turnPredicate(parentColumn, turnRelation, wantedIds));
    query.values.push(...wantedIds, BigInt(turnRelation.maxRowid));
  } else if (turnIds.size) {
    const ids = [...turnIds];
    query.clauses.push(idPredicate(parentColumn, ids));
    query.values.push(...ids);
  }
}

export function sessionRelation(context: TableReadContext): RelationQuery {
  const { threadColumn } = context.schema;
  const { wantedIds } = context.state;
  const query: RelationQuery = { clauses: [], values: [] };
  if (threadColumn && wantedIds.length) {
    query.clauses.push(idPredicate(threadColumn, wantedIds));
    query.values.push(...wantedIds);
  }
  if (!threadColumn) relateParent(context, query);
  return query;
}
