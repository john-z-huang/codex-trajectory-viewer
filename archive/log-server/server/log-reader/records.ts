import type { LogEntry } from "../types.js";
import type { Filters, SearchState } from "./model.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function recordForLine(
  buffer: Buffer,
  byteLength: number,
  truncated: boolean,
): Pick<LogEntry, "raw" | "record" | "error"> {
  const raw = buffer.subarray(0, byteLength).toString("utf8");
  if (truncated) return { raw, record: null, error: "line_too_large" };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed))
      return { raw, record: null, error: "invalid_record" };
    return { raw, record: parsed, error: null };
  } catch {
    return { raw, record: null, error: "invalid_json" };
  }
}

export function searchSegment(state: SearchState, segment: Buffer): void {
  const needle = state.needle;
  if (!needle || state.matched) return;
  const combined = state.tail.length
    ? Buffer.concat([state.tail, segment])
    : segment;
  if (combined.indexOf(needle) >= 0) {
    state.matched = true;
    return;
  }
  state.tail = combined.subarray(
    Math.max(0, combined.length - needle.length + 1),
  );
}

export function lineMatches(
  entry: LogEntry,
  filters: Filters,
  qMatched: boolean,
): boolean {
  if (filters.q !== undefined && !qMatched) return false;
  const fields = [
    ["level", filters.level],
    ["source", filters.source],
    ["operation_id", filters.operationId],
    ["request_id", filters.requestId],
  ] as const;
  if (!fields.some(([, value]) => Boolean(value))) return true;
  const record = entry.record;
  if (!record) return false;
  return fields.every(
    ([key, value]) => value === undefined || record[key] === value,
  );
}
