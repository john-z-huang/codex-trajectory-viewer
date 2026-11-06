import { createHash } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  withSQLiteSnapshot,
  type SQLiteSnapshotOptions,
} from "./sqlite-snapshot.js";
import {
  AnalysisError,
  AnalysisTokens,
  budgetError,
  digest,
  jsonBytes,
  utf8Prefix,
} from "./analysis-utils.js";
import { isJsonRecord, type JsonRecord, type Session } from "./types.js";
import {
  ALL_SQLITE_FILTER_SIGNATURE,
  SQLITE_ITEM_TYPES,
  recordFilterType,
  sqliteFilterTypeSql,
  type TypeFilters,
} from "./analysis-filters.js";
import { readJsonTopType } from "./analysis-json-stream.js";

export const ANALYSIS_TABLES = Object.freeze({
  threads: "state_5.sqlite",
  thread_turns: "thread_history_1.sqlite",
  thread_items: "thread_history_1.sqlite",
  thread_goals: "goals_1.sqlite",
});
export type AnalysisTable = keyof typeof ANALYSIS_TABLES;
type CellType = "text" | "integer" | "real" | "blob" | "null";
interface TableState {
  max: string;
  hash: string;
  schema: string;
  turn?: TableState;
}
interface Relation {
  columns: string[];
  rowid: string;
  where: string;
  values: SQLInputValue[];
  schema: string;
  turn?: TableState;
}
interface Snapshot {
  database: DatabaseSync;
  relation: Relation;
  state: TableState;
  totalRows: number;
}
interface Field {
  name: string;
  type: CellType;
  byteLength: number;
  value: string | number | null;
  encoding?: "utf-8" | "base64";
  truncated: boolean;
}
interface Cell {
  type: CellType;
  length: number;
  scalar?: string | number | null;
  bytes?: Buffer;
}
const CHUNK = 16 * 1024;
const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const stale = (): AnalysisError =>
  new AnalysisError(
    409,
    "stale_revision",
    "SQLite 来源已更改，请重新获取会话概览。",
  );
const unavailable = (): AnalysisError =>
  new AnalysisError(
    503,
    "source_unavailable",
    "SQLite 数据源缺失或 schema 不支持此会话关联。",
  );

function schemaFor(db: DatabaseSync, table: AnalysisTable) {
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

/** Resolve only allowlisted tables and schema-inspected identifiers. */
function relationFor(
  db: DatabaseSync,
  table: AnalysisTable,
  ids: string[],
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
  const turns = relationFor(db, "thread_turns", ids);
  const turnId = turns.columns.find((name) => ["turn_id", "id"].includes(name));
  if (!turnId) throw unavailable();
  const turn = fingerprint(db, "thread_turns", turns, previous?.turn);
  return {
    ...info,
    where: `${quote(parent)} IN (SELECT ${quote(turnId)} FROM thread_turns WHERE (${turns.where}) AND ${quote(turns.rowid)} <= ?)`,
    values: [...turns.values, BigInt(turn.max)],
    turn,
  };
}

function cell(
  db: DatabaseSync,
  table: AnalysisTable,
  relation: Relation,
  rowid: string,
  column: string,
): Cell {
  const from = `FROM ${quote(table)} WHERE ${quote(relation.rowid)} = ?`;
  const result = db
    .prepare(
      `SELECT typeof(${quote(column)}) AS kind, length(CAST(${quote(column)} AS BLOB)) AS bytes ${from}`,
    )
    .get(BigInt(rowid));
  if (!result) throw stale();
  const type = String(result.kind) as CellType;
  if (!["text", "integer", "real", "blob", "null"].includes(type))
    throw unavailable();
  if (type === "null")
    return { type, length: 0, scalar: null, bytes: Buffer.alloc(0) };
  if (type === "integer" || type === "real") {
    const statement = db.prepare(`SELECT ${quote(column)} AS value ${from}`);
    statement.setReadBigInts(true);
    const value = statement.get(BigInt(rowid))?.value;
    const scalar =
      typeof value === "bigint"
        ? value <= BigInt(Number.MAX_SAFE_INTEGER) &&
          value >= BigInt(Number.MIN_SAFE_INTEGER)
          ? Number(value)
          : String(value)
        : typeof value === "number" && Number.isFinite(value)
          ? value
          : String(value);
    const bytes = Buffer.from(String(scalar));
    return { type, length: bytes.length, scalar, bytes };
  }
  const length = Number(result.bytes);
  if (!Number.isSafeInteger(length) || length < 0) throw unavailable();
  return { type, length };
}

function bytesFor(
  db: DatabaseSync,
  table: AnalysisTable,
  relation: Relation,
  rowid: string,
  column: string,
  value: Cell,
  offset: number,
  length: number,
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

function jsonFallbackSql(columns: readonly string[]): string {
  return columns.includes("item_json")
    ? `CASE WHEN typeof("item_json") = 'text' THEN NOT json_valid("item_json") ELSE 0 END`
    : "0";
}

function rowFilterType(
  db: DatabaseSync,
  table: AnalysisTable,
  relation: Relation,
  rowid: string,
  record: JsonRecord,
): string {
  const fallback = String(record.filter_type);
  if (!record.json_fallback || table !== "thread_items") return fallback;
  const value = cell(db, table, relation, rowid, "item_json");
  const parsed = readJsonTopType(
    (offset, length) =>
      bytesFor(db, table, relation, rowid, "item_json", value, offset, length),
    value.length,
  );
  return parsed.valid && parsed.type !== null
    ? recordFilterType(parsed.type, SQLITE_ITEM_TYPES)
    : fallback;
}

function fingerprint(
  db: DatabaseSync,
  table: AnalysisTable,
  relation: Relation,
  previous?: TableState,
): TableState {
  if (previous && previous.schema !== relation.schema) throw stale();
  const maxStatement = db.prepare(
    `SELECT COALESCE(MAX(${quote(relation.rowid)}), 0) AS maximum FROM ${quote(table)} WHERE ${relation.where}`,
  );
  maxStatement.setReadBigInts(true);
  const max =
    previous?.max ?? String(maxStatement.get(...relation.values)?.maximum ?? 0);
  const hash = createHash("sha256").update(relation.schema);
  if (relation.turn) hash.update(JSON.stringify(relation.turn));
  const rows = db.prepare(
    `SELECT ${quote(relation.rowid)} AS rid FROM ${quote(table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? ORDER BY ${quote(relation.rowid)}`,
  );
  rows.setReadBigInts(true);
  for (const row of rows.iterate(...relation.values, BigInt(max))) {
    const rowid = String(row.rid);
    hash.update(JSON.stringify([rowid]));
    for (const name of relation.columns) {
      const value = cell(db, table, relation, rowid, name);
      hash.update(JSON.stringify([name, value.type, value.length]));
      if (value.type === "real" && typeof value.scalar === "number") {
        const exact = Buffer.alloc(8);
        exact.writeDoubleBE(value.scalar);
        hash.update(exact);
      } else
        for (let offset = 0; offset < value.length; offset += CHUNK)
          hash.update(
            bytesFor(db, table, relation, rowid, name, value, offset, CHUNK),
          );
      hash.update("\n");
    }
  }
  const state = {
    max,
    schema: relation.schema,
    hash: hash.digest("base64url"),
    ...(relation.turn ? { turn: relation.turn } : {}),
  };
  if (previous && state.hash !== previous.hash) throw stale();
  return state;
}

function tableState(value: unknown): TableState {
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

export class AnalysisSQLiteStore {
  constructor(
    private readonly tokens: AnalysisTokens,
    private readonly options: SQLiteSnapshotOptions,
  ) {}

  private async snapshot<T>(
    session: Session,
    table: AnalysisTable,
    revision: string | undefined,
    read: (snapshot: Snapshot, revision: string) => T,
  ): Promise<T> {
    let previous: JsonRecord | undefined;
    if (revision) {
      previous = this.tokens.read(revision, "stale_revision");
      if (
        previous.k !== "sqlite" ||
        previous.s !== session.id ||
        previous.t !== table
      )
        throw stale();
    }
    try {
      const result = await withSQLiteSnapshot(
        ANALYSIS_TABLES[table],
        this.options,
        (filePath, identity) => {
          if (previous && previous.f !== identity.token) throw stale();
          const db = new DatabaseSync(filePath, {
            readOnly: true,
            enableForeignKeyConstraints: false,
          });
          try {
            db.exec("BEGIN DEFERRED");
            const old = previous ? tableState(previous.b) : undefined;
            let relation: Relation;
            try {
              relation = relationFor(
                db,
                table,
                [
                  ...new Set(
                    [session.sessionId, session.threadId].filter(
                      (id): id is string => Boolean(id),
                    ),
                  ),
                ],
                old,
              );
            } catch (error) {
              if (previous) throw stale();
              throw error;
            }
            const state = fingerprint(db, table, relation, old);
            const totalRows = Number(
              db
                .prepare(
                  `SELECT COUNT(*) AS count FROM ${quote(table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ?`,
                )
                .get(...relation.values, BigInt(state.max))?.count ?? 0,
            );
            const nextRevision =
              revision ??
              this.tokens.sign({
                k: "sqlite",
                s: session.id,
                t: table,
                f: identity.token,
                b: state as unknown as JsonRecord,
              });
            const value = read(
              { database: db, relation, state, totalRows },
              nextRevision,
            );
            db.exec("COMMIT");
            return value;
          } finally {
            db.close();
          }
        },
      );
      return result.value;
    } catch (error) {
      if (error instanceof AnalysisError) throw error;
      const code = isJsonRecord(error) ? error.code : undefined;
      if (code === "SQLITE_BUSY")
        throw new AnalysisError(503, "busy", "SQLite 数据源繁忙，请稍后重试。");
      throw unavailable();
    }
  }

  async overview(session: Session) {
    const entries = [];
    for (const table of Object.keys(ANALYSIS_TABLES) as AnalysisTable[]) {
      try {
        entries.push(
          await this.snapshot(session, table, undefined, (state, revision) => ({
            database: ANALYSIS_TABLES[table],
            table,
            available: true,
            revision,
            totalRows: state.totalRows,
          })),
        );
      } catch (error) {
        entries.push({
          database: ANALYSIS_TABLES[table],
          table,
          available: false,
          reason:
            error instanceof AnalysisError
              ? error.message
              : "SQLite 来源不可用。",
        });
      }
    }
    return entries;
  }

  private binding(session: Session, table: AnalysisTable, revision: string) {
    return { s: session.id, t: table, v: digest(revision) };
  }
  private readPosition(
    token: string,
    kind: string,
    session: Session,
    table: AnalysisTable,
    revision: string,
  ) {
    const value = this.tokens.read(token);
    const binding = this.binding(session, table, revision);
    if (
      value.k !== kind ||
      value.s !== binding.s ||
      value.t !== binding.t ||
      value.v !== binding.v
    )
      throw new AnalysisError(
        400,
        "invalid_cursor",
        "分页或行引用与当前会话、表及版本不匹配。",
      );
    return value;
  }

  async page(
    session: Session,
    table: AnalysisTable,
    revision: string,
    cursor: string | null,
    limit: number,
    maxBytes: number,
    filters?: TypeFilters,
  ) {
    const position = cursor
      ? this.readPosition(cursor, "sql-page", session, table, revision)
      : { i: 0, c: 0 };
    const all = table === "thread_items" ? ALL_SQLITE_FILTER_SIGNATURE : null;
    if (cursor && (position.f ?? all) !== (filters?.signature ?? all))
      throw new AnalysisError(
        400,
        "invalid_cursor",
        "分页游标与当前类型筛选不匹配。",
      );
    if (
      !Number.isSafeInteger(position.i) ||
      !Number.isSafeInteger(position.c) ||
      Number(position.i) < 0 ||
      Number(position.c) < 0
    )
      throw new AnalysisError(400, "invalid_cursor", "分页位置无效。");
    return this.snapshot(session, table, revision, (snapshot) => {
      const { database: db, relation, state, totalRows } = snapshot;
      let index = Number(position.i),
        columnIndex = Number(position.c);
      if (index > totalRows || columnIndex >= relation.columns.length)
        throw new AnalysisError(400, "invalid_cursor", "分页位置超出范围。");
      const rows: Array<{
        rowRef: string;
        rowIndex: number;
        fields: Field[];
        fieldsComplete: boolean;
        filterType: string;
      }> = [];
      let scanned = 0;
      const scanLimit = 500;
      const next = (i: number, c: number) =>
        i >= totalRows
          ? null
          : this.tokens.sign({
              k: "sql-page",
              ...this.binding(session, table, revision),
              i,
              c,
              ...(filters ? { f: filters.signature } : {}),
            });
      const body = () => ({
        source: "sqlite" as const,
        database: ANALYSIS_TABLES[table],
        table,
        revision,
        totalRows,
        rows,
        nextCursor: next(index, columnIndex),
        ...(filters
          ? {
              filters: filters.metadata,
              scan: {
                scanned,
                scanLimit,
                scanLimited: scanned >= scanLimit && index < totalRows,
              },
            }
          : {}),
      });
      const order = relation.columns.includes("rollout_ordinal")
        ? `${quote("rollout_ordinal")}, ${quote(relation.rowid)}`
        : quote(relation.rowid);
      const statement = db.prepare(
        `SELECT ${quote(relation.rowid)} AS rid, ${table === "thread_items" ? sqliteFilterTypeSql(relation.columns) : "'other'"} AS filter_type, ${table === "thread_items" ? jsonFallbackSql(relation.columns) : "0"} AS json_fallback FROM ${quote(table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? ORDER BY ${order} LIMIT ? OFFSET ?`,
      );
      statement.setReadBigInts(true);
      for (const record of statement.iterate(
        ...relation.values,
        BigInt(state.max),
        filters ? scanLimit : limit,
        index,
      )) {
        const rowid = String(record.rid);
        scanned += 1;
        const filterType = rowFilterType(db, table, relation, rowid, record);
        if (filters && !filters.effective.has(filterType)) {
          index += 1;
          columnIndex = 0;
          continue;
        }
        const row = {
          rowRef: this.tokens.sign({
            k: "sql-row",
            ...this.binding(session, table, revision),
            r: rowid,
          }),
          rowIndex: index + 1,
          fields: [] as Field[],
          fieldsComplete: false,
          filterType,
        };
        rows.push(row);
        while (columnIndex < relation.columns.length) {
          const name = relation.columns[columnIndex];
          const value = cell(db, table, relation, rowid, name);
          const raw = bytesFor(
            db,
            table,
            relation,
            rowid,
            name,
            value,
            0,
            Math.min(256, value.length),
          );
          const preview =
            value.type === "text"
              ? utf8Prefix(raw, Math.min(252, raw.length))
              : raw;
          const field: Field = {
            name,
            type: value.type,
            byteLength: value.length,
            value:
              value.scalar !== undefined
                ? value.scalar
                : value.type === "blob"
                  ? preview.toString("base64")
                  : preview.toString("utf8"),
            ...(value.type === "blob"
              ? { encoding: "base64" as const }
              : value.type === "text"
                ? { encoding: "utf-8" as const }
                : {}),
            truncated: preview.length < value.length,
          };
          row.fields.push(field);
          columnIndex += 1;
          row.fieldsComplete = columnIndex === relation.columns.length;
          const savedIndex = index,
            savedColumn = columnIndex;
          if (row.fieldsComplete) {
            index += 1;
            columnIndex = 0;
          }
          if (jsonBytes(body()) > maxBytes) {
            if (row.fieldsComplete) {
              index = savedIndex;
              columnIndex = savedColumn;
            }
            columnIndex -= 1;
            row.fields.pop();
            row.fieldsComplete = false;
            if (!row.fields.length) rows.pop();
            if (!rows.length) throw budgetError();
            return body();
          }
          if (row.fieldsComplete) break;
        }
        if (rows.length >= limit) break;
      }
      const result = body();
      if (jsonBytes(result) > maxBytes) throw budgetError();
      return result;
    });
  }

  async value(
    session: Session,
    table: AnalysisTable,
    revision: string,
    rowRef: string,
    column: string,
    offset: number,
    maxBytes: number,
  ) {
    const position = this.readPosition(
      rowRef,
      "sql-row",
      session,
      table,
      revision,
    );
    if (typeof position.r !== "string" || !/^-?[0-9]+$/.test(position.r))
      throw new AnalysisError(400, "invalid_cursor", "行引用无效。");
    const rowid = position.r;
    return this.snapshot(
      session,
      table,
      revision,
      ({ database: db, relation, state }) => {
        if (!relation.columns.includes(column))
          throw new AnalysisError(
            400,
            "invalid_input",
            "列名不在当前表 schema 中。",
          );
        const row = db
          .prepare(
            `SELECT 1 AS found FROM ${quote(table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? AND ${quote(relation.rowid)} = ?`,
          )
          .get(...relation.values, BigInt(state.max), BigInt(rowid));
        if (!row)
          throw new AnalysisError(404, "not_found", "当前会话表中未找到此行。");
        const value = cell(db, table, relation, rowid, column);
        if (offset > value.length)
          throw new AnalysisError(
            400,
            "invalid_input",
            "offset 超出字段范围。",
          );
        if (value.type === "text" && offset > 0 && offset < value.length) {
          const first = bytesFor(
            db,
            table,
            relation,
            rowid,
            column,
            value,
            offset,
            1,
          )[0];
          if ((first & 0xc0) === 0x80)
            throw new AnalysisError(
              400,
              "invalid_input",
              "offset 必须落在 UTF-8 字符边界。",
            );
        }
        const bytes = bytesFor(
          db,
          table,
          relation,
          rowid,
          column,
          value,
          offset,
          Math.min(CHUNK + 4, value.length - offset),
        );
        const encoding =
          value.type === "blob" ? ("base64" as const) : ("utf-8" as const);
        const body = (length: number) => {
          const safe =
            value.type === "text"
              ? utf8Prefix(bytes, length)
              : bytes.subarray(0, length);
          return {
            source: "sqlite" as const,
            database: ANALYSIS_TABLES[table],
            table,
            revision,
            rowRef,
            column,
            type: value.type,
            encoding,
            byteLength: value.length,
            offset,
            nextOffset: offset + safe.length,
            done: offset + safe.length >= value.length,
            chunk: safe.toString(encoding === "base64" ? "base64" : "utf8"),
          };
        };
        let low = 0,
          high = Math.min(CHUNK, bytes.length);
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (jsonBytes(body(middle)) <= maxBytes) low = middle;
          else high = middle - 1;
        }
        const result = body(low);
        if (
          jsonBytes(result) > maxBytes ||
          (!result.done && result.nextOffset === offset)
        )
          throw budgetError();
        return result;
      },
    );
  }

  async search(
    session: Session,
    revision: string,
    query: string,
    afterIndex: number,
    filters?: TypeFilters,
  ) {
    const readCursor = (rowIndex: number) =>
      this.tokens.sign({
        k: "sql-page",
        ...this.binding(session, "thread_items", revision),
        i: rowIndex - 1,
        c: 0,
        f: filters?.signature ?? ALL_SQLITE_FILTER_SIGNATURE,
      });
    return this.snapshot(
      session,
      "thread_items",
      revision,
      ({ database: db, relation, state, totalRows }) => {
        if (afterIndex > totalRows)
          throw new AnalysisError(
            400,
            "invalid_input",
            "afterIndex 超出历史范围。",
          );
        const clauses = relation.columns.map(
          (name) =>
            `(typeof(${quote(name)}) = 'text' AND instr(${quote(name)}, ?) > 0)`,
        );
        const order = relation.columns.includes("rollout_ordinal")
          ? `${quote("rollout_ordinal")}, ${quote(relation.rowid)}`
          : quote(relation.rowid);
        const filterTypeSql = sqliteFilterTypeSql(relation.columns);
        if (filters) {
          const end = Math.min(totalRows, afterIndex + 500);
          const statement = db.prepare(
            `SELECT ${quote(relation.rowid)} AS rid, (${clauses.join(" OR ")}) AS matched, ${filterTypeSql} AS filter_type, ${jsonFallbackSql(relation.columns)} AS json_fallback FROM thread_items WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? ORDER BY ${order} LIMIT ? OFFSET ?`,
          );
          statement.setReadBigInts(true);
          let scanned = 0,
            rowIndex: number | null = null,
            filterType: string | undefined;
          for (const record of statement.iterate(
            ...relation.columns.map(() => query),
            ...relation.values,
            BigInt(state.max),
            end - afterIndex,
            afterIndex,
          )) {
            scanned += 1;
            if (!record.matched) continue;
            const type = rowFilterType(
              db,
              "thread_items",
              relation,
              String(record.rid),
              record,
            );
            if (record.matched && filters.effective.has(type)) {
              rowIndex = afterIndex + scanned;
              filterType = type;
              break;
            }
          }
          const nextAfterIndex = afterIndex + scanned;
          return {
            source: "sqlite" as const,
            table: "thread_items" as const,
            revision,
            rowIndex,
            totalRows,
            done: nextAfterIndex >= totalRows,
            nextAfterIndex,
            ...(filterType ? { filterType } : {}),
            ...(rowIndex !== null ? { readCursor: readCursor(rowIndex) } : {}),
            filters: filters.metadata,
            scan: {
              scanned,
              scanLimit: 500,
              scanLimited: scanned >= 500 && nextAfterIndex < totalRows,
            },
          };
        }
        const statement = db.prepare(
          `SELECT idx, rid, filter_type, json_fallback FROM (SELECT ROW_NUMBER() OVER (ORDER BY ${order}) AS idx, ${quote(relation.rowid)} AS rid, (${clauses.join(" OR ")}) AS matched, ${filterTypeSql} AS filter_type, ${jsonFallbackSql(relation.columns)} AS json_fallback FROM thread_items WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ?) WHERE idx > ? AND matched LIMIT 1`,
        );
        statement.setReadBigInts(true);
        const found = statement.get(
          ...relation.columns.map(() => query),
          ...relation.values,
          BigInt(state.max),
          afterIndex,
        );
        const rowIndex = found ? Number(found.idx) : null;
        return {
          source: "sqlite" as const,
          table: "thread_items" as const,
          revision,
          rowIndex,
          totalRows,
          done: rowIndex === null || rowIndex >= totalRows,
          ...(rowIndex !== null ? { readCursor: readCursor(rowIndex) } : {}),
          ...(found
            ? {
                filterType: rowFilterType(
                  db,
                  "thread_items",
                  relation,
                  String(found.rid),
                  found,
                ),
              }
            : {}),
        };
      },
    );
  }
}

/** Only summary columns are projected; large text is shortened inside SQLite. */
export async function readAnalysisThreadSummaries(
  sessions: Session[],
  options: SQLiteSnapshotOptions,
  query?: string | null,
): Promise<Map<string, JsonRecord>> {
  if (!sessions.length) return new Map();
  try {
    return (
      await withSQLiteSnapshot("state_5.sqlite", options, (filePath) => {
        const db = new DatabaseSync(filePath, {
          readOnly: true,
          enableForeignKeyConstraints: false,
        });
        try {
          db.exec("BEGIN DEFERRED");
          const { columns } = schemaFor(db, "threads");
          const key =
            columns.find((name) =>
              [
                "thread_id",
                "threadId",
                "thread_id_str",
                "thread_uuid",
                "session_id",
              ].includes(name),
            ) ?? columns.find((name) => name === "id");
          if (!key) return new Map<string, JsonRecord>();
          const accepted = [
            "name",
            "title",
            "preview",
            "first_user_message",
            "cwd",
            "archived",
            "updated_at",
            "updated_at_ms",
          ].filter((name) => columns.includes(name));
          const selected = accepted.map((name) =>
            name === "cwd"
              ? `CASE WHEN typeof(${quote(name)}) = 'text' AND length(CAST(${quote(name)} AS BLOB)) <= 65536 THEN ${quote(name)} ELSE NULL END AS ${quote(name)}`
              : `CASE WHEN typeof(${quote(name)}) = 'text' THEN substr(${quote(name)}, 1, 512) WHEN typeof(${quote(name)}) IN ('integer', 'real') THEN ${quote(name)} ELSE NULL END AS ${quote(name)}`,
          );
          if (columns.includes("cwd"))
            selected.push(
              "CASE WHEN typeof(cwd) = 'text' AND length(CAST(cwd AS BLOB)) > 65536 THEN 1 ELSE 0 END AS __analysis_cwd_too_large",
            );
          const searchColumns = query
            ? accepted.filter((name) =>
                [
                  "name",
                  "title",
                  "preview",
                  "first_user_message",
                  "cwd",
                ].includes(name),
              )
            : [];
          if (searchColumns.length)
            selected.push(
              `(${searchColumns.map((name) => `(typeof(${quote(name)}) = 'text' AND instr(${quote(name)}, ?) > 0)`).join(" OR ")}) AS __analysis_query_match`,
            );
          const statement = db.prepare(
            `SELECT ${selected.join(", ")} FROM threads WHERE ${quote(key)} = ? LIMIT 1`,
          );
          const summaries = new Map<string, JsonRecord>();
          for (const session of sessions) {
            const row = statement.get(
              ...searchColumns.map(() => query ?? ""),
              session.sessionId,
            );
            if (row?.__analysis_cwd_too_large) throw budgetError();
            if (row) {
              delete row.__analysis_cwd_too_large;
              summaries.set(session.sessionId, row);
            }
          }
          db.exec("COMMIT");
          return summaries;
        } finally {
          db.close();
        }
      })
    ).value;
  } catch (error) {
    if (error instanceof AnalysisError && error.code === "budget_too_small")
      throw error;
    return new Map();
  }
}
