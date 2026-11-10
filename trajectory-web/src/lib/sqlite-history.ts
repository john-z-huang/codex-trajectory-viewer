import { property } from "./json-fields.ts";
import type {
  SqliteProjection,
  SqliteTimelineEntry,
} from "../types/timeline.ts";
import {
  itemProjection,
  sqliteItemType,
  itemKind,
} from "./sqlite-history/items.ts";
import { summaryProjection } from "./sqlite-history/metadata.ts";
import { timestampValue } from "./sqlite-history/fields.ts";
export { sqliteItemType } from "./sqlite-history/items.ts";
export { SQLITE_ITEM_TYPES } from "./sqlite-history/catalog.ts";
export const SQLITE_TEXT_CHUNK_SIZE = 8000;
/** 生成可安全展示的摘要，原始行由查看入口单独保留。 */
export function projectSqliteRow(
  table: string,
  row: unknown,
): SqliteProjection {
  if (table === "thread_items") return itemProjection(row ?? {});
  return summaryProjection(table, row ?? {});
}

/** 将完整 SQLite 行适配为共享时间线记录，正文与原始行分别保留。 */
export function projectSqliteTimelineRow(
  row: unknown,
  lineNumber: number,
  revision = "",
): SqliteTimelineEntry {
  const projection = projectSqliteRow("thread_items", row);
  const type = sqliteItemType(row);
  const kind = itemKind(type);
  return {
    lineNumber,
    kind,
    filterType: type,
    source: "sqlite",
    title: projection.title,
    timestamp: timestampValue(
      property(row, "created_at_ms") ?? property(row, "started_at_ms"),
      "created_at_ms",
    ),
    fields: projection.fields,
    warning: projection.warning,
    contentParts: projection.blocks,
    subagentActivity: projection.subagentActivity,
    rawValue: row,
    originalLocator: { revision },
  };
}

/** 仅返回分段偏移，使文本有界展示且不复制完整内容。 */
export function textChunkOffsets(
  value: unknown,
  chunkSize = SQLITE_TEXT_CHUNK_SIZE,
): number[] {
  const text = String(value ?? "");
  const size =
    Number.isSafeInteger(chunkSize) && chunkSize > 0
      ? Math.max(2, chunkSize)
      : SQLITE_TEXT_CHUNK_SIZE;
  const offsets = [0];
  let start = 0;
  while (start < text.length) {
    const end = chunkEnd(text, start, size);
    offsets.push(end);
    start = end;
  }
  return offsets;
}

function chunkEnd(text: string, start: number, size: number): number {
  let end = Math.min(text.length, start + size);
  if (end < text.length) {
    const before = text.charCodeAt(end - 1);
    const after = text.charCodeAt(end);
    if (
      before >= 0xd800 &&
      before <= 0xdbff &&
      after >= 0xdc00 &&
      after <= 0xdfff
    )
      end -= 1;
    const newline = text.lastIndexOf("\n", end - 1);
    if (newline >= start + Math.floor(size / 2)) end = newline + 1;
  }
  if (end <= start) end = Math.min(text.length, start + size);

  return end;
}
