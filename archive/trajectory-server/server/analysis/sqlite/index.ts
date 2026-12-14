/**
 * 组合 SQLite 来源概览、分页、字段续读与历史搜索。
 */
import type { Session } from "../../types.js";
import type { SQLiteSnapshotOptions } from "../../sqlite-snapshot.js";
import { AnalysisError, AnalysisTokens } from "../protocol.js";
import {
  ANALYSIS_TABLES,
  type AnalysisTable,
  type SQLiteVersionScope,
} from "./model.js";
import { readSQLiteSnapshot } from "./snapshot.js";
import { pagePosition } from "./cursor.js";
import { readSQLitePage, type SQLitePageOptions } from "./page.js";
import {
  readSQLiteValue,
  valueRowid,
  type SQLiteValueOptions,
} from "./value.js";
import { searchSQLiteHistory, type HistorySearchOptions } from "./search.js";
export {
  ANALYSIS_TABLES,
  type AnalysisTable,
  type SQLiteVersionScope,
} from "./model.js";
export { readAnalysisThreadSummaries } from "./metadata.js";

/**
 * 组合固定 SQLite 表的版本化只读能力。
 */
export class AnalysisSQLiteStore {
  /**
   * 保存来源签名器及私有快照配置。
   */
  constructor(
    private readonly tokens: AnalysisTokens,
    private readonly options: SQLiteSnapshotOptions,
  ) {}
  /**
   * 读取各固定表的独立可用性和版本，失败来源单独降级。
   */
  async overview(session: Session) {
    const entries = [];
    for (const table of Object.keys(ANALYSIS_TABLES) as AnalysisTable[]) {
      try {
        entries.push(
          await readSQLiteSnapshot(
            {
              scope: { session, table },
              tokens: this.tokens,
              options: this.options,
            },
            (state) => ({
              database: ANALYSIS_TABLES[table],
              table,
              available: true,
              revision: state.revision,
              totalRows: state.totalRows,
            }),
          ),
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
  /**
   * 校验游标后在同一私有快照内读取字段页。
   */
  async page(
    scope: SQLiteVersionScope,
    request: SQLitePageOptions & { cursor: string | null },
  ) {
    const position = pagePosition(this.tokens, scope, request);
    return readSQLiteSnapshot(
      { scope, tokens: this.tokens, options: this.options },
      (context) => readSQLitePage(context, request, position),
    );
  }
  /**
   * 校验行引用后在私有快照内分块读取字段原值。
   */
  async value(scope: SQLiteVersionScope, request: SQLiteValueOptions) {
    const rowid = valueRowid(this.tokens, scope, request.rowRef);
    return readSQLiteSnapshot(
      { scope, tokens: this.tokens, options: this.options },
      (context) => readSQLiteValue(context, request, rowid),
    );
  }
  /**
   * 按当前来源版本搜索下一匹配位置。
   */
  async search(
    session: Session,
    revision: string,
    request: HistorySearchOptions,
  ) {
    const scope = { session, table: "thread_items" as const, revision };
    return readSQLiteSnapshot(
      { scope, tokens: this.tokens, options: this.options },
      (context) => searchSQLiteHistory(context, request),
    );
  }
}
