import type { DatabaseSync } from "node:sqlite";
import type {
  DatabaseReadResult,
  DatabaseTableResult,
  TableReadContext,
  TableReadState,
} from "./model.js";
import { readTableSchema, sessionRelation } from "./relations.js";
import {
  constrainSnapshot,
  schemaSnapshot,
  SupplementRevisionError,
} from "./revision.js";
import { countRows, readPage, searchRows } from "./table-query.js";
import { attachTurnMessages } from "./turn-messages.js";

function missingTable(table: string): DatabaseTableResult {
  return {
    table,
    available: false,
    rows: [],
    reason: "table not present in this schema",
  };
}

function tableUnavailable(
  table: string,
  existing: Set<string>,
  state: TableReadState,
): boolean {
  const { snapshot } = state;
  if (snapshot?.expected && snapshot.state.tables[table] === null) return true;
  if (existing.has(table)) return false;
  if (snapshot?.expected) throw new SupplementRevisionError();
  if (snapshot) snapshot.state.tables[table] = null;
  return true;
}

function readRelatedTable(
  context: TableReadContext,
  result: DatabaseReadResult,
): void {
  const { table, state } = context;
  const query = sessionRelation(context);
  if (!query.clauses.length) {
    if (state.snapshot) schemaSnapshot(context);
    result.tables.push({
      table,
      available: true,
      rows: [],
      reason: "schema has no supported session relation column",
    });
    return;
  }
  constrainSnapshot(context, query);
  const totalRows = countRows(context, query);
  if (state.search) {
    if (table === "thread_items")
      result.search = searchRows(context, query, totalRows);
    result.tables.push({ table, available: true, rows: [] });
    return;
  }
  result.tables.push(readPage(context, query, totalRows));
}

export function readTables(
  database: DatabaseSync,
  tableNames: readonly string[],
  state: TableReadState,
): DatabaseReadResult {
  const existing = new Set(
    database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => String(row.name)),
  );
  const result: DatabaseReadResult = { available: true, tables: [] };
  for (const table of tableNames) {
    if (tableUnavailable(table, existing, state)) {
      result.tables.push(missingTable(table));
      continue;
    }
    const schema = readTableSchema(database, table);
    if (!schema.columns.length) continue;
    readRelatedTable({ database, table, schema, state }, result);
  }
  if (!state.search) attachTurnMessages(database, result, state);
  return result;
}
