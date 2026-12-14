/**
 * 组织可续读的 SQLite 行字段预览和响应预算。
 */
import {
  AnalysisError,
  budgetError,
  jsonBytes,
  utf8Prefix,
} from "../protocol.js";
import {
  sqliteFilterTypeSql,
  type TypeFilters,
} from "../conversation/index.js";
import {
  ANALYSIS_TABLES,
  quote,
  rowOrder,
  type Field,
  type Cell,
  type SQLiteReadContext,
} from "./model.js";
import { cell, bytesFor } from "./cell.js";
import { jsonFallbackSql, rowFilterType } from "./filter.js";
import { versionBinding } from "./cursor.js";
import type { JsonRecord } from "../../types.js";

export interface SQLitePageOptions {
  limit: number;
  maxBytes: number;
  filters?: TypeFilters;
}
interface PagePosition {
  index: number;
  columnIndex: number;
}
interface PageRow {
  rowRef: string;
  rowIndex: number;
  fields: Field[];
  fieldsComplete: boolean;
  filterType: string;
}
const SCAN_LIMIT = 500;

/**
 * 保留字段类型并生成受限文本或 base64 预览。
 */
function previewValue(value: Cell, preview: Buffer) {
  if (value.scalar !== undefined) return value.scalar;
  if (value.type === "blob") return preview.toString("base64");
  return preview.toString("utf8");
}

/**
 * 读取当前列的类型、长度及预览信息。
 */
function fieldPreview(
  context: SQLiteReadContext,
  field: { rowid: string; column: string },
): Field {
  const address = {
    db: context.database,
    table: context.table,
    relation: context.relation,
    ...field,
  };
  const value = cell(address);
  const raw = bytesFor(address, value, {
    offset: 0,
    length: Math.min(256, value.length),
  });
  const preview =
    value.type === "text" ? utf8Prefix(raw, Math.min(252, raw.length)) : raw;
  const encoding: "base64" | "utf-8" =
    value.type === "blob" ? "base64" : "utf-8";
  return {
    name: field.column,
    type: value.type,
    byteLength: value.length,
    value: previewValue(value, preview),
    ...(["blob", "text"].includes(value.type) ? { encoding } : {}),
    truncated: preview.length < value.length,
  };
}

/**
 * 维护 SQLite 字段页、行引用及有界继续位置。
 */
class SQLitePage {
  private readonly rows: PageRow[] = [];
  private scanned = 0;
  /**
   * 绑定当前副本、字段页预算与已验证的分页位置。
   */
  constructor(
    private readonly context: SQLiteReadContext,
    private readonly options: SQLitePageOptions,
    private readonly position: PagePosition,
  ) {
    if (
      position.index > context.totalRows ||
      position.columnIndex >= context.relation.columns.length
    )
      throw new AnalysisError(400, "invalid_cursor", "分页位置超出范围。");
  }
  /**
   * 签发绑定有效筛选和字段位置的继续游标。
   */
  private nextCursor() {
    if (this.position.index >= this.context.totalRows) return null;
    return this.context.tokens.sign({
      k: "sql-page",
      ...versionBinding(this.context),
      i: this.position.index,
      c: this.position.columnIndex,
      ...(this.options.filters ? { f: this.options.filters.signature } : {}),
    });
  }
  /**
   * 组装当前累计内容和继续位置的响应。
   */
  body() {
    const { filters } = this.options;
    return {
      source: "sqlite" as const,
      database: ANALYSIS_TABLES[this.context.table],
      table: this.context.table,
      revision: this.context.revision,
      totalRows: this.context.totalRows,
      rows: this.rows,
      nextCursor: this.nextCursor(),
      ...(filters
        ? {
            filters: filters.metadata,
            scan: {
              scanned: this.scanned,
              scanLimit: SCAN_LIMIT,
              scanLimited:
                this.scanned >= SCAN_LIMIT &&
                this.position.index < this.context.totalRows,
            },
          }
        : {}),
    };
  }
  /**
   * 在预算内提交当前字段，超限时保留其续读位置。
   */
  private appendField(row: PageRow, rowid: string): boolean {
    const previous = { ...this.position };
    row.fields.push(
      fieldPreview(this.context, {
        rowid,
        column: this.context.relation.columns[this.position.columnIndex],
      }),
    );
    this.position.columnIndex += 1;
    row.fieldsComplete =
      this.position.columnIndex === this.context.relation.columns.length;
    if (row.fieldsComplete) {
      this.position.index += 1;
      this.position.columnIndex = 0;
    }
    if (jsonBytes(this.body()) <= this.options.maxBytes) return true;
    // 预算回退恢复到未返回字段，游标必须继续同一原始行，不能丢列。
    Object.assign(this.position, previous);
    row.fields.pop();
    row.fieldsComplete = false;
    if (!row.fields.length) this.rows.pop();
    if (!this.rows.length) throw budgetError();
    return false;
  }
  /**
   * 接收当前行或字段，并按预算决定是否提交进度。
   */
  consume(record: JsonRecord): boolean {
    this.scanned += 1;
    const rowid = String(record.rid);
    const filterType = rowFilterType(this.context, rowid, record);
    if (
      this.options.filters &&
      !this.options.filters.effective.has(filterType)
    ) {
      this.position.index += 1;
      this.position.columnIndex = 0;
      return true;
    }
    const row: PageRow = {
      rowRef: this.context.tokens.sign({
        k: "sql-row",
        ...versionBinding(this.context),
        r: rowid,
      }),
      rowIndex: this.position.index + 1,
      fields: [],
      fieldsComplete: false,
      filterType,
    };
    this.rows.push(row);
    while (this.position.columnIndex < this.context.relation.columns.length) {
      if (!this.appendField(row, rowid)) return false;
      if (row.fieldsComplete) break;
    }
    return this.rows.length < this.options.limit;
  }
}

/**
 * 按固定表范围读取有界行字段并保留继续位置。
 */
export function readSQLitePage(
  context: SQLiteReadContext,
  options: SQLitePageOptions,
  position: PagePosition,
) {
  const page = new SQLitePage(context, options, position);
  const { database: db, relation, state, table } = context;
  const classification =
    table === "thread_items"
      ? sqliteFilterTypeSql(relation.columns)
      : "'other'";
  const fallback =
    table === "thread_items" ? jsonFallbackSql(relation.columns) : "0";
  const statement = db.prepare(
    `SELECT ${quote(relation.rowid)} AS rid, ${classification} AS filter_type, ${fallback} AS json_fallback FROM ${quote(table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ? ORDER BY ${rowOrder(relation)} LIMIT ? OFFSET ?`,
  );
  statement.setReadBigInts(true);
  for (const record of statement.iterate(
    ...relation.values,
    BigInt(state.max),
    options.filters ? SCAN_LIMIT : options.limit,
    position.index,
  )) {
    if (!page.consume(record)) break;
  }
  const result = page.body();
  if (jsonBytes(result) > options.maxBytes) throw budgetError();
  return result;
}
