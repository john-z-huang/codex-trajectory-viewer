/**
 * 将 HTTP 参数适配到 SQLite 公共读取能力。
 */
import { ANALYSIS_TABLES, type AnalysisTable } from "./sqlite/index.js";
import { AnalysisError, integerParam, requiredParam } from "./protocol.js";
import { parseTypeFilters } from "./conversation/index.js";
import { optional, type AnalysisSessionContext } from "./http.js";

/**
 * 限制类型筛选仅用于历史表并转换分页参数。
 */
function sqlitePage(context: AnalysisSessionContext) {
  const { url, sqlite, session, maxBytes } = context;
  const table = tableParam(url);
  if (
    table !== "thread_items" &&
    (url.searchParams.has("includeTypes") ||
      url.searchParams.has("excludeTypes"))
  )
    throw new AnalysisError(
      400,
      "invalid_input",
      "类型筛选仅适用于 thread_items 历史记录。",
    );
  return sqlite.page(
    { session, table, revision: requiredParam(url, "revision") },
    {
      cursor: optional(url, "cursor"),
      limit: integerParam(url, "limit", { fallback: 5, min: 1, max: 50 }),
      maxBytes,
      filters: parseTypeFilters(url, "sqlite"),
    },
  );
}
/**
 * 将允许的 SQLite 视图映射到公共读取能力。
 */
export function sqliteView(context: AnalysisSessionContext, view: string) {
  const { url, sqlite, session, maxBytes } = context;
  if (view === "sqlite") return sqlitePage(context);
  if (view === "sqlite-value")
    return sqlite.value(
      {
        session,
        table: tableParam(url),
        revision: requiredParam(url, "revision"),
      },
      {
        rowRef: requiredParam(url, "rowRef"),
        column: requiredParam(url, "column", 65536),
        offset: integerParam(url, "offset", {
          fallback: 0,
          min: 0,
          max: Number.MAX_SAFE_INTEGER,
        }),
        maxBytes,
      },
    );
  return sqlite.search(session, requiredParam(url, "revision"), {
    query: requiredParam(url, "q", 256),
    afterIndex: integerParam(url, "afterIndex", {
      fallback: 0,
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    }),
    filters: parseTypeFilters(url, "sqlite"),
  });
}

/**
 * 仅接受固定来源表枚举，不允许任意 SQL 标识符。
 */
export function tableParam(url: URL): AnalysisTable {
  const table = requiredParam(url, "table", 64);
  if (!Object.hasOwn(ANALYSIS_TABLES, table))
    throw new AnalysisError(
      400,
      "invalid_input",
      "table 必须是受支持的 SQLite 表。",
    );
  return table as AnalysisTable;
}
