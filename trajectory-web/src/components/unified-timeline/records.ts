import { property } from "../../lib/json-fields.ts";
import {
  projectSqliteRow,
  projectSqliteTimelineRow,
} from "../../lib/sqlite-history.ts";
import type { SqliteSourceDto } from "../../types/api.ts";
import type {
  LegacyRolloutEntry,
  TimelineDisplayFields,
} from "../../types/timeline.ts";
import type { EventEvidence } from "./types.ts";

export function identifier(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
export function timestamp(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function decodedPayload(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}
function eventDetail(record: unknown) {
  const payload = property(record, "payload");
  if (property(record, "type") !== "event_msg")
    return { type: identifier(property(payload, "type")) ?? "", payload };
  const type = identifier(property(payload, "type"));
  if (type) return { type, payload };
  const key =
    payload && typeof payload === "object" ? Object.keys(payload)[0] : "";
  return { type: key ?? "", payload: property(payload, key) };
}
function callRole(type: string): EventEvidence["callRole"] {
  if (
    [
      "function_call",
      "custom_tool_call",
      "exec_command_begin",
      "mcp_tool_call_begin",
    ].includes(type)
  )
    return "call";
  if (
    [
      "function_call_output",
      "custom_tool_call_output",
      "exec_command_end",
      "mcp_tool_call_end",
      "functionCallOutput",
    ].includes(type)
  )
    return "result";
  return null;
}
export function jsonlEvidence(
  entry: LegacyRolloutEntry,
  index: number,
): EventEvidence {
  const recordType = identifier(property(entry.record, "type")) ?? "";
  const detail = eventDetail(entry.record);
  const type =
    recordType === "event_msg" || recordType === "response_item"
      ? detail.type
      : recordType;
  return {
    id: `jsonl-${entry.lineNumber}-${index}`,
    source: "jsonl",
    timestamp: timestamp(entry.timestamp),
    entry,
    turnId:
      identifier(property(detail.payload, "turn_id")) ??
      identifier(property(entry.record, "turn_id")),
    callId: identifier(property(detail.payload, "call_id")),
    itemId:
      identifier(property(detail.payload, "item_id")) ??
      identifier(property(detail.payload, "id")),
    type,
    callRole: callRole(type),
    order: index,
    relations: [],
  };
}
function metadataEntry(
  table: string,
  row: unknown,
  index: number,
): TimelineDisplayFields {
  const projection = projectSqliteRow(table, row);
  return {
    lineNumber: index + 1,
    kind: "metadata",
    source: "sqlite",
    title: projection.title,
    fields: projection.fields,
    contentParts: projection.blocks,
    timestamp: metadataTimestamp(row),
    warning: projection.warning,
    rawValue: row,
  };
}
function metadataTimestamp(row: unknown): string | null {
  const value =
    property(row, "created_at_ms") ?? property(row, "started_at_ms");
  if (value === null || value === undefined || value === "") return null;
  return timestamp(Number(value));
}
function sqliteEvidence(
  row: unknown,
  context: { location: string; table: string; index: number },
): EventEvidence {
  const { location, table, index } = context;
  const payload = decodedPayload(property(row, "item_json"));
  const entry =
    table === "thread_items"
      ? projectSqliteTimelineRow(row, index + 1)
      : metadataEntry(table, row, index);
  const type =
    identifier(property(payload, "type")) ??
    identifier(property(row, "item_type")) ??
    table;
  return {
    id: `sqlite-${location}-${index}`,
    source: "sqlite",
    timestamp: timestamp(entry.timestamp),
    entry,
    turnId: sqliteTurnId(row, table),
    callId:
      identifier(property(payload, "call_id")) ??
      identifier(property(payload, "callId")) ??
      identifier(property(row, "call_id")),
    itemId:
      table === "thread_items"
        ? (identifier(property(row, "item_id")) ??
          identifier(property(row, "id")))
        : null,
    type,
    callRole: callRole(type),
    order: index,
    relations: [],
  };
}
function sqliteTurnId(row: unknown, table: string): string | null {
  const id =
    identifier(property(row, "turn_id")) ??
    identifier(property(row, "thread_turn_id"));
  return (
    id ?? (table === "thread_turns" ? identifier(property(row, "id")) : null)
  );
}
export function sqliteEvents(
  sources: readonly SqliteSourceDto[],
): EventEvidence[] {
  return sources.flatMap((source, sourceIndex) =>
    source.tables.flatMap((table, tableIndex) =>
      table.rows.map((row, index) =>
        sqliteEvidence(row, {
          location: `${sourceIndex}-${tableIndex}`,
          table: table.table,
          index,
        }),
      ),
    ),
  );
}
