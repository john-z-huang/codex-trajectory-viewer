export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export const ENUMS: Record<string, readonly string[]> = {
  route: [
    "sessions_list",
    "sessions_detail",
    "sessions_window",
    "sessions_page",
    "sessions_raw",
    "sessions_download",
    "sessions_search",
    "sessions_history",
    "sessions_history_search",
    "static",
    "unknown_api",
    "method_not_allowed",
    "logs_ingest",
  ],
  outcome: [
    "sent",
    "aborted",
    "failed",
    "success",
    "failure",
    "cancelled",
    "stale",
    "degraded",
    "rejected",
    "dispatched",
    "queued",
  ],
  classification: ["normal", "expected_stale", "client_error", "server_error"],
  error_type: [
    "Error",
    "TypeError",
    "RangeError",
    "SyntaxError",
    "AbortError",
    "RolloutReaderError",
    "SupplementRevisionError",
    "SQLiteError",
    "NetworkError",
    "UnknownError",
  ],
  error_code: [
    "internal_error",
    "read_error",
    "stale_revision",
    "invalid_json",
    "invalid_event",
    "invalid_origin",
    "invalid_content_type",
    "payload_too_large",
    "too_many_events",
    "rate_limited",
    "deduplicated",
    "log_write_failed",
    "log_root_unsafe",
    "sqlite_unavailable",
    "sqlite_schema",
    "sqlite_corrupt",
    "sqlite_permission",
    "aborted",
    "queue_full",
    "listen_failed",
    "unhandled_rejection",
    "window_error",
    "render_error",
    "recoverable_render_error",
  ],
  database: ["state_5.sqlite", "thread_history_1.sqlite", "goals_1.sqlite"],
  state: ["available", "missing", "degraded", "recovered", "error"],
  ui_action: [
    "open",
    "reactivate",
    "close",
    "switch",
    "filter",
    "page",
    "jump",
    "search",
    "expand",
    "collapse",
    "fragment",
    "start",
    "success",
    "failure",
    "cancel",
    "precheck",
    "dispatch",
    "stream_start",
    "stream_end",
    "stream_abort",
    "local_dispatch",
  ],
  ui_source: ["jsonl", "sqlite", "list", "history", "tree", "aggregate"],
  ui_result: [
    "success",
    "failure",
    "cancelled",
    "stale",
    "degraded",
    "dispatched",
  ],
  ui_error: [
    "network",
    "http",
    "abort",
    "parse",
    "clipboard",
    "render",
    "unknown",
  ],
};

/**
 * 只保留符合允许格式的关联标识符。
 */
export function safeId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

/**
 * 校验可记录的时间表示。
 */
export function safeTime(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 40) return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.getTime()) &&
    /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)
  );
}

/**
 * 只保留范围内的有限数值。
 */
export function safeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.min(Math.trunc(value), 1_000_000_000)
    : undefined;
}

/**
 * 拒绝白名单之外的诊断枚举值。
 */
export function safeEnum(name: string, value: unknown): string | undefined {
  const alias: Record<string, string> = {
    action: "ui_action",
    data_source: "ui_source",
    result: "ui_result",
  };
  const allowed = ENUMS[name] ?? ENUMS[alias[name]];
  return typeof value === "string" && allowed?.includes(value)
    ? value
    : undefined;
}
