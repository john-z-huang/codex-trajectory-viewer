import type { DatabaseSync } from "node:sqlite";
import type { JsonRecord } from "../types.js";
import type {
  DatabaseReadResult,
  TableReadContext,
  TableReadState,
  TableSchema,
} from "./model.js";
import { jsonSafe, quoteIdentifier } from "./catalog.js";
import { readTableSchema, sessionRelation } from "./relations.js";

function relatedItem(
  items: JsonRecord[],
  schema: TableSchema,
  target: { turn: JsonRecord; id: unknown },
): JsonRecord | null {
  const { turn, id } = target;
  const idColumn = schema.idColumn;
  if (id == null || !idColumn) return null;
  const matches = items.filter(
    (item) =>
      item[idColumn] === id &&
      (!schema.threadColumn ||
        item[schema.threadColumn] === turn[schema.threadColumn]) &&
      (!schema.parentColumn ||
        item[schema.parentColumn] === (turn.turn_id ?? turn.id)),
  );
  // 重复 ID 无法唯一关联时不猜测，避免展示其他轮次的消息。
  return matches.length === 1 ? matches[0]! : null;
}

function readReferencedItems(
  context: TableReadContext,
  turns: JsonRecord[],
): JsonRecord[] {
  const { database, schema, state } = context;
  const ids = [
    ...new Set(
      turns.flatMap((row) => [row.first_user_item_id, row.final_agent_item_id]),
    ),
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
  const query = sessionRelation(context);
  if (!ids.length || !query.clauses.length || !schema.idColumn) return [];
  // 两张表已完成快照校验；关联查询沿用消息行上界，避免重复扫描哈希。
  const maximum = state.snapshot?.state.tables.thread_items?.maxRowid;
  if (maximum !== undefined && schema.rowid) {
    query.clauses = [
      `(${query.clauses.join(" OR ")}) AND ${quoteIdentifier(schema.rowid)} <= ?`,
    ];
    query.values.push(BigInt(maximum));
  }
  const statement = database.prepare(
    `SELECT * FROM thread_items WHERE (${query.clauses.join(" OR ")}) AND ${quoteIdentifier(schema.idColumn)} IN (${ids.map(() => "?").join(",")})`,
  );
  statement.setReadBigInts(true);
  return statement.all(...query.values, ...ids).map(jsonSafe);
}

export function attachTurnMessages(
  database: DatabaseSync,
  result: DatabaseReadResult,
  state: TableReadState,
): void {
  const turns = result.tables.find((table) => table.table === "thread_turns");
  const items = result.tables.find((table) => table.table === "thread_items");
  if (!turns?.rows.length || !items?.available) return;
  const schema = readTableSchema(database, "thread_items");
  schema.idColumn = ["item_id", "id"].find((column) =>
    schema.columns.includes(column),
  );
  if (!schema.idColumn) return;
  const rows = readReferencedItems(
    { database, table: "thread_items", schema, state },
    turns.rows,
  );
  turns.turnMessages = turns.rows.map((turn) => ({
    firstUserItem: relatedItem(rows, schema, {
      turn,
      id: turn.first_user_item_id,
    }),
    finalAgentItem: relatedItem(rows, schema, {
      turn,
      id: turn.final_agent_item_id,
    }),
  }));
}
