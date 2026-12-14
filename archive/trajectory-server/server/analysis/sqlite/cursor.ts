/**
 * 签发并校验绑定会话、表版本与筛选的分页引用。
 */
import { AnalysisError, digest, type AnalysisTokens } from "../protocol.js";
import {
  ALL_SQLITE_FILTER_SIGNATURE,
  type TypeFilters,
} from "../conversation/index.js";
import type { SQLiteVersionScope } from "./model.js";

/**
 * 绑定会话、表及来源版本，拒绝跨来源复用。
 */
export function versionBinding(scope: SQLiteVersionScope) {
  return { s: scope.session.id, t: scope.table, v: digest(scope.revision) };
}

/**
 * 验证签名位置引用及其会话版本范围。
 */
export function readPosition(
  tokens: AnalysisTokens,
  scope: SQLiteVersionScope,
  locator: { token: string; kind: string },
) {
  const value = tokens.read(locator.token);
  const binding = versionBinding(scope);
  if (
    value.k !== locator.kind ||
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

/**
 * 解析分页位置并核对有效筛选集合。
 */
export function pagePosition(
  tokens: AnalysisTokens,
  scope: SQLiteVersionScope,
  page: { cursor: string | null; filters?: TypeFilters },
) {
  const position = page.cursor
    ? readPosition(tokens, scope, { token: page.cursor, kind: "sql-page" })
    : { i: 0, c: 0 };
  const all =
    scope.table === "thread_items" ? ALL_SQLITE_FILTER_SIGNATURE : null;
  if (page.cursor && (position.f ?? all) !== (page.filters?.signature ?? all))
    throw new AnalysisError(
      400,
      "invalid_cursor",
      "分页游标与当前类型筛选不匹配。",
    );
  validatePagePosition(position);
  return { index: Number(position.i), columnIndex: Number(position.c) };
}

/**
 * 拒绝越界或结构不合法的字段分页位置。
 */
function validatePagePosition(position: Record<string, unknown>): void {
  if (
    !Number.isSafeInteger(position.i) ||
    !Number.isSafeInteger(position.c) ||
    Number(position.i) < 0 ||
    Number(position.c) < 0
  )
    throw new AnalysisError(400, "invalid_cursor", "分页位置无效。");
}
