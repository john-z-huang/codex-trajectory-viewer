import type { LogSource, LogLevel } from "./types.js";

export type FieldKind =
  "number" | "boolean" | "enum" | "id" | "stack" | "ui_source";

export type EventSpec = {
  source: LogSource;
  level: LogLevel;
  fields: Record<string, FieldKind>;
};

export const SPECS: Record<string, EventSpec> = {
  server_start: { source: "server", level: "info", fields: {} },
  server_shutdown: { source: "server", level: "info", fields: {} },
  listen_failed: {
    source: "server",
    level: "error",
    fields: { error_type: "enum", error_code: "enum", stack: "stack" },
  },
  discovery_complete: {
    source: "server",
    level: "info",
    fields: {
      sessions: "number",
      dirs_skipped: "number",
      files_skipped: "number",
      missing_count: "number",
      permission_count: "number",
      unsafe_count: "number",
      io_count: "number",
    },
  },
  sqlite_source_state: {
    source: "server",
    level: "info",
    fields: { database: "enum", state: "enum", error_code: "enum" },
  },
  sqlite_source_warning: {
    source: "server",
    level: "warn",
    fields: { database: "enum", state: "enum", error_code: "enum" },
  },
  reader_index: {
    source: "server",
    level: "info",
    fields: {
      line_count: "number",
      total_bytes: "number",
      index_bytes: "number",
      stride: "number",
      summary_complete: "boolean",
    },
  },
  request_processing_error: {
    source: "server",
    level: "error",
    fields: {
      route: "enum",
      error_type: "enum",
      error_code: "enum",
      stack: "stack",
    },
  },
  request_cancelled: {
    source: "server",
    level: "debug",
    fields: { route: "enum" },
  },
  expected_stale_snapshot: {
    source: "server",
    level: "info",
    fields: { route: "enum" },
  },
  logger_drop_summary: {
    source: "server",
    level: "warn",
    fields: { dropped_count: "number", queued_count: "number" },
  },
  http_request_terminal: {
    source: "http",
    level: "info",
    fields: {
      route: "enum",
      status: "number",
      bytes: "number",
      duration_ms: "number",
      outcome: "enum",
      classification: "enum",
    },
  },
  http_request_failed: {
    source: "http",
    level: "error",
    fields: {
      route: "enum",
      status: "number",
      bytes: "number",
      duration_ms: "number",
      outcome: "enum",
      classification: "enum",
    },
  },
  http_request_aborted: {
    source: "http",
    level: "debug",
    fields: {
      route: "enum",
      status: "number",
      bytes: "number",
      duration_ms: "number",
      outcome: "enum",
      classification: "enum",
    },
  },
  browser_refresh: {
    source: "browser",
    level: "info",
    fields: {
      action: "enum",
      outcome: "enum",
      duration_ms: "number",
      result_count: "number",
      operation_id: "id",
    },
  },
  browser_list_request: {
    source: "browser",
    level: "info",
    fields: {
      status: "number",
      duration_ms: "number",
      queue_ms: "number",
      network_ms: "number",
      server_ms: "number",
      outcome: "enum",
      error_code: "enum",
      result_count: "number",
      operation_id: "id",
    },
  },
  browser_detail_request: {
    source: "browser",
    level: "info",
    fields: {
      route: "enum",
      status: "number",
      queue_ms: "number",
      network_ms: "number",
      server_ms: "number",
      outcome: "enum",
      error_code: "enum",
      operation_id: "id",
    },
  },
  browser_tab: {
    source: "browser",
    level: "info",
    fields: { action: "enum", tab_id: "id", operation_id: "id" },
  },
  browser_source: {
    source: "browser",
    level: "info",
    fields: {
      action: "enum",
      data_source: "ui_source",
      tab_id: "id",
      operation_id: "id",
    },
  },
  browser_filter: {
    source: "browser",
    level: "info",
    fields: {
      data_source: "ui_source",
      query_length: "number",
      result_count: "number",
      hidden_count: "number",
      operation_id: "id",
    },
  },
  browser_navigation: {
    source: "browser",
    level: "info",
    fields: {
      action: "enum",
      data_source: "ui_source",
      query_length: "number",
      result_count: "number",
      page: "number",
      line: "number",
      offset: "number",
      count: "number",
      outcome: "enum",
      operation_id: "id",
    },
  },
  browser_raw: {
    source: "browser",
    level: "info",
    fields: {
      action: "enum",
      data_source: "ui_source",
      page: "number",
      line: "number",
      offset: "number",
      outcome: "enum",
      operation_id: "id",
    },
  },
  browser_copy: {
    source: "browser",
    level: "info",
    fields: {
      action: "enum",
      data_source: "ui_source",
      count: "number",
      outcome: "enum",
      operation_id: "id",
    },
  },
  browser_download: {
    source: "browser",
    level: "info",
    fields: {
      action: "enum",
      data_source: "ui_source",
      line: "number",
      offset: "number",
      count: "number",
      outcome: "enum",
      operation_id: "id",
    },
  },
  browser_error: {
    source: "browser",
    level: "warn",
    fields: {
      error_type: "enum",
      error_code: "enum",
      action: "enum",
      operation_id: "id",
    },
  },
};

export const BROWSER_EVENT_FIELDS = Object.freeze(
  Object.fromEntries(
    Object.entries(SPECS)
      .filter(([, spec]) => spec.source === "browser")
      .map(([event, spec]) => [event, Object.keys(spec.fields)]),
  ),
);
