import { validateBaseUrl } from "../shared/loopback-url.js";
import { withTypeFilters, type TypeFilters } from "./type-filters.js";
import {
  HistorySearchSchema,
  OverviewSchema,
  RolloutPageSchema,
  RolloutRawSchema,
  RolloutSearchSchema,
  SessionListSchema,
  SqlitePageSchema,
  SqliteTableSchema,
  SqliteValueSchema,
  type SqliteTable,
} from "./schemas.js";

import { McpClientError } from "../shared/errors.js";
import {
  makeServerOptionsFromEnv,
  type McpServerOptions,
} from "./http/client-options.js";
import { AnalysisHttpTransport } from "./http/analysis-http.js";

export class TrajectoryApiClient {
  readonly baseUrl: URL;
  private readonly transport: AnalysisHttpTransport;
  constructor(options: McpServerOptions = {}) {
    const environment = makeServerOptionsFromEnv();
    this.baseUrl = validateBaseUrl(options.baseUrl ?? environment.baseUrl);
    this.transport = new AnalysisHttpTransport(this.baseUrl, {
      ...options,
      timeoutMs: options.timeoutMs ?? environment.timeoutMs,
    });
  }

  async listSessions(
    query: {
      sessionId?: string;
      q?: string;
      cwd?: string;
      archived?: "all" | "only" | "exclude";
      limit?: number;
      cursor?: string;
      maxBytes: number;
    },
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams();
    for (const key of [
      "sessionId",
      "q",
      "cwd",
      "archived",
      "limit",
      "cursor",
      "maxBytes",
    ] as const) {
      const value = query[key];
      if (value !== undefined) params.set(key, String(value));
    }
    return this.transport.read(
      { path: "/api/mcp/sessions", params: params, signal: signal },
      SessionListSchema,
    );
  }

  overview(sessionRef: string, maxBytes: number, signal?: AbortSignal) {
    this.validateRef(sessionRef);
    return this.transport.read(
      {
        path: `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
        params: new URLSearchParams({
          view: "overview",
          maxBytes: String(maxBytes),
        }),
        signal: signal,
      },
      OverviewSchema,
    );
  }

  rolloutPage(
    sessionRef: string,
    revision: string,
    line: number,
    limit: number,
    maxBytes: number,
    signal?: AbortSignal,
    filters?: TypeFilters,
  ) {
    this.validateRef(sessionRef);
    return this.transport.read(
      {
        path: `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
        params: withTypeFilters(
          new URLSearchParams({
            view: "page",
            revision,
            line: String(line),
            limit: String(limit),
            maxBytes: String(maxBytes),
          }),
          filters,
        ),
        signal: signal,
      },
      RolloutPageSchema,
    );
  }

  rolloutRaw(
    sessionRef: string,
    revision: string,
    line: number,
    offset: number,
    maxBytes: number,
    signal?: AbortSignal,
  ) {
    this.validateRef(sessionRef);
    return this.transport.read(
      {
        path: `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
        params: new URLSearchParams({
          view: "raw",
          revision,
          line: String(line),
          offset: String(offset),
          maxBytes: String(maxBytes),
        }),
        signal: signal,
      },
      RolloutRawSchema,
    );
  }

  rolloutSearch(
    sessionRef: string,
    revision: string,
    q: string,
    afterLine: number,
    signal?: AbortSignal,
    filters?: TypeFilters,
  ) {
    this.validateRef(sessionRef);
    return this.transport.read(
      {
        path: `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
        params: withTypeFilters(
          new URLSearchParams({
            view: "search",
            revision,
            q,
            afterLine: String(afterLine),
          }),
          filters,
        ),
        signal: signal,
      },
      RolloutSearchSchema,
    );
  }

  sqlitePage(
    sessionRef: string,
    table: SqliteTable,
    revision: string,
    cursor: string | undefined,
    limit: number,
    maxBytes: number,
    signal?: AbortSignal,
    filters?: TypeFilters,
  ) {
    this.validateRef(sessionRef);
    const params = new URLSearchParams({
      view: "sqlite",
      table,
      revision,
      limit: String(limit),
      maxBytes: String(maxBytes),
    });
    if (cursor !== undefined) params.set("cursor", cursor);
    withTypeFilters(params, filters);
    return this.transport.read(
      {
        path: `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
        params: params,
        signal: signal,
      },
      SqlitePageSchema,
    );
  }

  sqliteValue(
    sessionRef: string,
    table: SqliteTable,
    revision: string,
    rowRef: string,
    column: string,
    offset: number,
    maxBytes: number,
    signal?: AbortSignal,
  ) {
    this.validateRef(sessionRef);
    return this.transport.read(
      {
        path: `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
        params: new URLSearchParams({
          view: "sqlite-value",
          table,
          revision,
          rowRef,
          column,
          offset: String(offset),
          maxBytes: String(maxBytes),
        }),
        signal: signal,
      },
      SqliteValueSchema,
    );
  }

  historySearch(
    sessionRef: string,
    revision: string,
    q: string,
    afterIndex: number,
    signal?: AbortSignal,
    filters?: TypeFilters,
  ) {
    this.validateRef(sessionRef);
    return this.transport.read(
      {
        path: `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
        params: withTypeFilters(
          new URLSearchParams({
            view: "history-search",
            table: "thread_items",
            revision,
            q,
            afterIndex: String(afterIndex),
          }),
          filters,
        ),
        signal: signal,
      },
      HistorySearchSchema,
    );
  }

  private validateRef(sessionRef: string): void {
    if (!/^[A-Za-z0-9_-]{1,16384}$/.test(sessionRef)) {
      throw new McpClientError(
        "invalid_input",
        "sessionRef must be an opaque base64url identifier.",
        "Use the sessionRef returned by list_sessions or get_session.",
      );
    }
  }
}

export function validateSqliteTable(value: string): SqliteTable {
  const parsed = SqliteTableSchema.safeParse(value);
  if (!parsed.success)
    throw new McpClientError(
      "invalid_input",
      "Unsupported SQLite table.",
      "Use threads, thread_turns, thread_items, or thread_goals.",
    );
  return parsed.data;
}
