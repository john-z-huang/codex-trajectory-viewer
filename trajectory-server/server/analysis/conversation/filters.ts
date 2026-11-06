/**
 * 校验类型筛选并生成父组展开后的有效匹配集合。
 */
import { AnalysisError, digest } from "../protocol.js";
import { classifyJsonlLine } from "./projection.js";
import {
  JSONL_RECORD_TYPES,
  SQLITE_ITEM_TYPES,
  type ConversationTypeOption,
} from "./catalog.js";
export { JSONL_RECORD_TYPES, SQLITE_ITEM_TYPES } from "./catalog.js";
export { recordFilterType, jsonlRecordFilterType } from "./record-filter.js";
export interface TypeFilters {
  metadata: {
    includeTypes: string[] | null;
    excludeTypes: string[];
  };
  effective: ReadonlySet<string>;
  signature: string;
}
/**
 * 展开类型父组的全部后代叶节点。
 */
export function descendants(option: ConversationTypeOption): string[] {
  return option.children
    ? option.children.flatMap(descendants)
    : [option.value];
}
export const ALL_SQLITE_FILTER_SIGNATURE = digest(
  JSON.stringify(SQLITE_ITEM_TYPES.flatMap(descendants).sort()),
);
/**
 * 建立公开类型 key 到有效叶集合的映射。
 */
export function filterMap(
  tree: readonly ConversationTypeOption[],
  result = new Map<string, string[]>(),
): Map<string, string[]> {
  for (const option of tree) {
    result.set(option.value, descendants(option));
    if (option.children) filterMap(option.children, result);
  }
  return result;
}
/**
 * 校验类型数组并计算排除优先的有效集合。
 */
export function parseTypeFilters(
  url: URL,
  source: "jsonl" | "sqlite",
): TypeFilters | undefined {
  const include = url.searchParams.get("includeTypes"),
    exclude = url.searchParams.get("excludeTypes");
  if (include === null && exclude === null) return undefined;
  const tree = source === "jsonl" ? JSONL_RECORD_TYPES : SQLITE_ITEM_TYPES;
  const map = filterMap(tree);
  /**
   * 解析当前来源的类型数组并拒绝未知筛选 key。
   */
  const parse = (raw: string | null): string[] | null => {
    if (raw === null) return null;
    let value: unknown;
    try {
      if (raw.length > 16384) throw new Error();
      value = JSON.parse(raw);
    } catch {
      throw new AnalysisError(
        400,
        "invalid_input",
        "类型筛选必须为有效的 JSON 字符串数组。",
      );
    }
    if (
      !Array.isArray(value) ||
      value.length > 64 ||
      value.some((item) => typeof item !== "string" || !map.has(item))
    )
      throw new AnalysisError(
        400,
        "invalid_input",
        "类型筛选包含未知类型或超出数组上限。",
      );
    return [...new Set(value as string[])].sort();
  };
  const includeTypes = parse(include),
    excludeTypes = parse(exclude) ?? [];
  const effective = new Set(
    includeTypes === null
      ? tree.flatMap(descendants)
      : includeTypes.flatMap((key) => map.get(key) ?? []),
  );
  for (const key of excludeTypes)
    for (const leaf of map.get(key) ?? []) effective.delete(leaf);
  return {
    metadata: { includeTypes, excludeTypes },
    effective,
    signature: digest(JSON.stringify([...effective].sort())),
  };
}
/**
 * 生成固定历史表的类型分类 SQL 表达式。
 */
export function sqliteFilterTypeSql(columns: readonly string[]): string {
  const known = SQLITE_ITEM_TYPES.flatMap(descendants).filter(
    (type) => type !== "other",
  );
  /**
   * 把 JSON 类型取值映射为允许的历史筛选叶节点。
   */
  const classify = (expression: string) =>
    `CASE ${expression} ${known.map((type) => `WHEN '${type}' THEN '${type}'`).join(" ")} ELSE 'other' END`;
  const fallback = columns.includes("item_type")
    ? classify('"item_type"')
    : "'other'";
  if (!columns.includes("item_json")) return fallback;
  const lastType = `(SELECT type FROM json_each("item_json") WHERE key = 'type' ORDER BY id DESC LIMIT 1)`;
  const lastValue = `(SELECT value FROM json_each("item_json") WHERE key = 'type' ORDER BY id DESC LIMIT 1)`;
  return `CASE WHEN typeof("item_json") = 'text' THEN CASE WHEN json_valid("item_json") THEN CASE WHEN json_type("item_json") = 'object' AND ${lastType} = 'text' AND length(CAST(${lastValue} AS BLOB)) > 0 THEN ${classify(lastValue)} ELSE ${fallback} END ELSE ${fallback} END ELSE ${fallback} END`;
}
export const jsonlFilterType = classifyJsonlLine;
