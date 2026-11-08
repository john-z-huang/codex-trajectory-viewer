import { HISTORY_PAGE_SIZE, jsonSafe, quoteIdentifier } from "./catalog.js";
import type {
  DatabaseTableResult,
  HistorySearchResult,
  RelationQuery,
  SQLiteRow,
  TableReadContext,
} from "./model.js";

export function countRows(
  context: TableReadContext,
  query: RelationQuery,
): number {
  const value = context.database
    .prepare(
      `SELECT COUNT(*) AS count FROM ${quoteIdentifier(context.table)} WHERE ${query.clauses.join(" OR ")}`,
    )
    .get(...query.values)?.count;
  if (
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "string"
  )
    return Number(value);
  return 0;
}

export function orderedQuery(
  context: TableReadContext,
  query: RelationQuery,
): string {
  const { table, schema, state } = context;
  const orderColumn = schema.columns.includes("rollout_ordinal")
    ? "rollout_ordinal"
    : "rowid";
  const order =
    state.snapshot && schema.rowid
      ? `${quoteIdentifier(orderColumn)}, ${quoteIdentifier(schema.rowid)}`
      : quoteIdentifier(orderColumn);
  return `SELECT * FROM ${quoteIdentifier(table)} WHERE ${query.clauses.join(" OR ")} ORDER BY ${order}`;
}

function rowMatches(row: SQLiteRow, query: string): boolean {
  return (
    JSON.stringify(jsonSafe(row)).includes(query) ||
    Object.values(row).some(
      (value) => typeof value === "string" && value.includes(query),
    )
  );
}

export function searchRows(
  context: TableReadContext,
  query: RelationQuery,
  totalRows: number,
): HistorySearchResult {
  const search = context.state.search;
  if (!search) throw new Error("history search query required");
  let first: number | null = null;
  let index = 0;
  const statement = context.database.prepare(orderedQuery(context, query));
  statement.setReadBigInts(true);
  for (const row of statement.iterate(...query.values)) {
    index += 1;
    if (!rowMatches(row, search.query)) continue;
    first ??= index;
    if (index > search.afterIndex) {
      return {
        rowIndex: index,
        page: Math.ceil(index / HISTORY_PAGE_SIZE),
        totalRows,
      };
    }
  }
  return {
    rowIndex: first,
    page: first === null ? null : Math.ceil(first / HISTORY_PAGE_SIZE),
    totalRows,
  };
}

function rememberTurnIds(context: TableReadContext, rows: SQLiteRow[]): void {
  const { idColumn } = context.schema;
  if (context.table !== "thread_turns" || !idColumn) return;
  for (const row of rows) {
    if (row[idColumn] != null) context.state.turnIds.add(String(row[idColumn]));
  }
}

export function readPage(
  context: TableReadContext,
  query: RelationQuery,
  totalRows: number,
): DatabaseTableResult {
  const paginated =
    context.table === "thread_turns" || context.table === "thread_items";
  const page = paginated ? context.state.historyPage : 1;
  const sql = orderedQuery(context, query);
  const rows = paginated
    ? context.database
        .prepare(`${sql} LIMIT ? OFFSET ?`)
        .all(...query.values, HISTORY_PAGE_SIZE, (page - 1) * HISTORY_PAGE_SIZE)
    : context.database.prepare(sql).all(...query.values);
  rememberTurnIds(context, rows);
  return {
    table: context.table,
    available: true,
    rows: rows.map(jsonSafe),
    ...(paginated
      ? {
          pagination: {
            page,
            pageSize: HISTORY_PAGE_SIZE,
            totalRows,
            hasMore: page * HISTORY_PAGE_SIZE < totalRows,
          },
        }
      : {}),
  };
}
