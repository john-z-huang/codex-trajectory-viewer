/** 保留 JSONL 逐行解析与轻量页投影的公共入口。 */
export { previewFromRecord } from "@codex-trajectory/rollout-preview/source";
export { projectRolloutLines } from "./rollout/projection.ts";
import { classify } from "./rollout/classification.ts";
import { jsonlRecordFilterType } from "./conversation-types.ts";
import { property } from "./json-fields.ts";
import type { LegacyRolloutEntry } from "../types/timeline.ts";

function legacyTimestamp(record: unknown): unknown {
  return record && typeof record === "object"
    ? (property(record, "timestamp") ?? null)
    : null;
}

function parseRawLine(
  raw: string,
  lineNumber: number,
): LegacyRolloutEntry | null {
  if (!raw.trim()) return null;
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch (error) {
    return {
      lineNumber,
      timestamp: null,
      kind: "invalid",
      title: "无法解析的记录",
      text: property(error, "message") ?? "无效 JSON",
      raw,
      record: null,
    };
  }

  try {
    const view = classify(record);
    return {
      lineNumber,
      timestamp: legacyTimestamp(record),
      ...view,
      filterType: jsonlRecordFilterType(record, view.kind),
      raw,
      record,
    };
  } catch (error) {
    return {
      lineNumber,
      timestamp: legacyTimestamp(record),
      kind: "invalid",
      title: "无法生成记录展示",
      text: property(error, "message") ?? "未知错误",
      raw,
      record,
    };
  }
}

/** Parse JSONL in physical line order without discarding malformed records. */
export function parseRolloutText(source: string): LegacyRolloutEntry[] {
  return source.split(/\r?\n/).flatMap((raw, index) => {
    const entry = parseRawLine(raw, index + 1);
    return entry ? [entry] : [];
  });
}
