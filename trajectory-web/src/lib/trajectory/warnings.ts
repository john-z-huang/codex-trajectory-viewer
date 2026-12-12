import type { SqliteSourceDto } from "../../types/api.ts";

/** 来源缺失或 schema 漂移不阻断 JSONL；状态必须随整合结果一起展示。 */
export function sourceWarnings(sources: readonly SqliteSourceDto[]): string[] {
  if (sources.length === 0)
    return ["SQLite 补充信息不可用；当前仅展示 JSONL 记录。"];
  const warnings: string[] = [];
  for (const source of sources) {
    if (!source.available || source.error)
      warnings.push(
        `${source.database} 不可用：${source.error || "文件缺失或无法读取"}。`,
      );
    for (const table of source.tables) {
      if (!table.available || table.reason)
        warnings.push(
          `${source.database} / ${table.table}：${table.reason || "表或关联字段不可用"}。`,
        );
    }
  }
  return warnings;
}
