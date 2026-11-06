import { asRecord, type JsonRecord } from "../shared/json-record.js";
import type { RolloutPage } from "./schemas.js";

export function rolloutPageLimit(
  source: { sessionRef: string; revision: string },
  maxBytes: number,
  requested: number,
): number {
  const { sessionRef, revision } = source;
  const targetPayloadBytes = Math.floor((maxBytes - 512) / 3);
  const envelopeBytes = Buffer.byteLength(
    JSON.stringify({
      source: "jsonl",
      sessionRef,
      revision,
      totalLines: 999999999,
      totalBytes: 999999999,
      startLine: 999999999,
      endLine: 999999999,
      pageSize: 32,
      requestedLimit: 32,
      limitReducedForMcpBudget: false,
      pageLimitedByServerBudget: false,
      lines: [],
      nextLine: 999999999,
    }),
    "utf8",
  );
  const availableForLines = Math.max(0, targetPayloadBytes - envelopeBytes);
  const capacity = Math.max(1, Math.floor(availableForLines / 240));
  return Math.min(requested, capacity);
}

const EVENT_METADATA_KEYS = new Set([
  "turn_id",
  "turnId",
  "call_id",
  "callId",
  "thread_id",
  "threadId",
  "id",
]);

function eventTypeFor(
  recordType: string | undefined,
  payload: JsonRecord | undefined,
): string | undefined {
  if (typeof payload?.type === "string") return payload.type;
  if (recordType !== "event_msg" || !payload) return undefined;
  // keyed event 的关联字段属于元数据，不能误当作事件名称。
  return Object.keys(payload).find((key) => !EVENT_METADATA_KEYS.has(key));
}

function turnIdFor(
  record: JsonRecord,
  payload: JsonRecord | undefined,
  nested: JsonRecord | undefined,
): unknown {
  return (
    record.turn_id ??
    record.turnId ??
    payload?.turn_id ??
    payload?.turnId ??
    nested?.turn_id ??
    nested?.turnId
  );
}

function callIdFor(
  record: JsonRecord,
  payload: JsonRecord | undefined,
  nested: JsonRecord | undefined,
): unknown {
  return (
    localCallId(record) ??
    payload?.call_id ??
    payload?.callId ??
    localCallId(nested)
  );
}

function localCallId(record: JsonRecord | undefined): unknown {
  return record?.call_id ?? record?.callId ?? record?.tool_call_id;
}

function projectCorrelation(
  record: JsonRecord,
  payload: JsonRecord | undefined,
  nested: JsonRecord | undefined,
): JsonRecord {
  const projection: JsonRecord = {};
  const turnId = turnIdFor(record, payload, nested);
  const callId = callIdFor(record, payload, nested);
  if (typeof turnId === "string" || typeof turnId === "number")
    projection.turnId = turnId;
  if (typeof callId === "string" || typeof callId === "number")
    projection.callId = callId;
  return projection;
}

function projectEvent(record: JsonRecord): JsonRecord {
  const recordType = typeof record.type === "string" ? record.type : undefined;
  const payload = asRecord(record.payload);
  const eventType = eventTypeFor(recordType, payload);
  if (!recordType && !eventType) return { kind: "unknown" };
  const nested =
    eventType && payload ? asRecord(payload[eventType]) : undefined;
  return {
    kind: "event",
    ...(recordType ? { recordType } : {}),
    ...(eventType ? { eventType } : {}),
    ...projectCorrelation(record, payload, nested),
  };
}

function jsonType(value: unknown): string {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  return typeof value;
}

function projectRaw(raw: string): JsonRecord {
  if (raw.length === 0) return { kind: "empty_line" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      kind: "malformed_json",
      parseError:
        error instanceof Error ? error.message.slice(0, 160) : "Invalid JSON",
    };
  }
  const record = asRecord(parsed);
  if (record) return projectEvent(record);
  return { kind: "unknown", jsonType: jsonType(parsed) };
}

export function projectLine(line: RolloutPage["lines"][number]): JsonRecord {
  const projection: JsonRecord = {
    lineNumber: line.lineNumber,
    byteLength: line.byteLength,
    kind: "unknown",
    rawAvailable: true,
    rawRef: { lineNumber: line.lineNumber, offset: 0 },
    ...(line.filterType === undefined ? {} : { filterType: line.filterType }),
  };
  if (line.oversized || line.raw === undefined)
    return { ...projection, kind: "oversized", oversized: true };
  return { ...projection, raw: line.raw, ...projectRaw(line.raw) };
}
