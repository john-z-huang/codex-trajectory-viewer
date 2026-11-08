import { property } from "../json-fields.ts";
import { ENUMS, EVENT_FIELDS, type BrowserEventName } from "./policy.ts";
import type {
  BrowserEvent,
  BrowserLogFields,
  BrowserLogContext,
} from "./model.ts";

const ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ERROR_TYPES = new Set(ENUMS.error_type);

export function createLogId(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto?.getRandomValues === "function")
    crypto.getRandomValues(bytes);
  else
    for (let i = 0; i < bytes.length; i += 1)
      bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const ID_FIELDS = new Set([
  "operation_id",
  "request_id",
  "client_id",
  "tab_id",
  "event_id",
]);
const ENUM_FIELDS = new Set([
  "route",
  "outcome",
  "error_type",
  "error_code",
  "action",
  "data_source",
]);
const COUNTER_FIELDS = new Set([
  "status",
  "duration_ms",
  "queue_ms",
  "network_ms",
  "server_ms",
  "result_count",
  "query_length",
  "hidden_count",
  "page",
  "line",
  "offset",
  "count",
]);

function safeCounter(field: string, value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return undefined;
  const safe = Math.min(Math.trunc(value), 1_000_000_000);
  if (field === "status" && (safe < 100 || safe > 599)) return undefined;
  return safe;
}

function safeValue(field: string, value: unknown): string | number | undefined {
  if (ID_FIELDS.has(field)) {
    return typeof value === "string" && ID_RE.test(value) ? value : undefined;
  }
  if (ENUM_FIELDS.has(field)) {
    return typeof value === "string" && ENUMS[field]?.includes(value)
      ? value
      : undefined;
  }
  if (COUNTER_FIELDS.has(field)) return safeCounter(field, value);
  return undefined;
}

export function safeBrowserError(error: unknown): { error_type: string } {
  const name =
    error && typeof error === "object" ? property(error, "name") : undefined;
  return {
    error_type:
      typeof name === "string" && ERROR_TYPES.has(name) ? name : "UnknownError",
  };
}

export function isBrowserEventName(name: string): name is BrowserEventName {
  return (
    Object.hasOwn(EVENT_FIELDS, name) &&
    Array.isArray(property(EVENT_FIELDS, name))
  );
}

export function createLogEvent(
  eventName: BrowserEventName,
  { fields, context }: { fields: BrowserLogFields; context: BrowserLogContext },
  metadata: { client_id: string; client_time: string; client_seq: number },
): BrowserEvent {
  const event: BrowserEvent = {
    event: eventName,
    event_id: createLogId(),
    ...metadata,
  };
  for (const name of ["operation_id", "request_id", "tab_id"] as const) {
    const value = safeValue(name, context[name] ?? fields[name]);
    if (value) event[name] = value;
  }
  for (const name of EVENT_FIELDS[eventName]) {
    const value = safeValue(name, fields[name]);
    if (value !== undefined) event[name] = value;
  }
  return event;
}
