import { z } from "zod";
import { withTypeFilters, type TypeFilters } from "./type-filters.js";
import {
  ApiErrorSchema,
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

const MIN_BYTES = 2048;
const MAX_BYTES = 65536;
const GET_URL_LIMIT_BYTES = 8192;
const POST_BODY_LIMIT_BYTES = 512 * 1024;
const SAFE_CODE = /^[a-z][a-z0-9_]{1,63}$/;

export class McpClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly recovery: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "McpClientError";
  }
}

export interface McpServerOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetcher?: typeof fetch;
  maxConcurrent?: number;
  maxQueue?: number;
  beforeRequest?: (signal: AbortSignal) => Promise<void>;
}

export function validateBaseUrl(input: string): URL {
  const match = /^http:\/\/127\.0\.0\.1(?::(\d{1,5}))?\/?$/.exec(input);
  let url: URL;
  try {
    if (
      !match ||
      (match[1] !== undefined &&
        (Number(match[1]) < 1 || Number(match[1]) > 65535))
    )
      throw new Error("invalid loopback URL");
    url = new URL(input);
  } catch {
    throw new McpClientError(
      "invalid_server_url",
      "CTV_MCP_SERVER_URL must be a loopback HTTP URL.",
      "Use http://127.0.0.1:4317 with no path, query, or credentials.",
    );
  }
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new McpClientError(
      "invalid_server_url",
      "The MCP client only connects to an IPv4 loopback HTTP server.",
      "Set CTV_MCP_SERVER_URL to http://127.0.0.1:PORT with no path, query, or credentials.",
    );
  }
  return url;
}

function readPositiveInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : fallback;
}

function abortFailure(signal: AbortSignal, timeoutMs: number): McpClientError {
  const timedOut =
    signal.reason instanceof Error && signal.reason.name === "TimeoutError";
  return new McpClientError(
    timedOut ? "server_timeout" : "request_cancelled",
    timedOut
      ? `The trajectory server did not respond within ${timeoutMs} ms.`
      : "The HTTP request was cancelled.",
    timedOut
      ? "Retry the read or increase CTV_MCP_TIMEOUT_MS."
      : "Retry the read when ready.",
  );
}

class RequestLimiter {
  private active = 0;
  private readonly waiting: Array<{
    resolve: (release: () => void) => void;
    reject: (error: Error) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
  }> = [];

  constructor(
    private readonly concurrent: number,
    private readonly maxQueue: number,
  ) {}

  acquire(signal: AbortSignal, timeoutMs: number): Promise<() => void> {
    if (signal.aborted) return Promise.reject(abortFailure(signal, timeoutMs));
    if (this.active < this.concurrent) {
      this.active += 1;
      return Promise.resolve(this.makeRelease());
    }
    if (this.waiting.length >= this.maxQueue) {
      return Promise.reject(
        new McpClientError(
          "server_busy",
          "Too many MCP reads are already queued.",
          "Wait for an active read to finish, then retry.",
        ),
      );
    }
    return new Promise((resolve, reject) => {
      const entry: (typeof this.waiting)[number] = { resolve, reject, signal };
      if (signal) {
        entry.onAbort = () => {
          const index = this.waiting.indexOf(entry);
          if (index >= 0) this.waiting.splice(index, 1);
          reject(abortFailure(signal, timeoutMs));
        };
        signal.addEventListener("abort", entry.onAbort, { once: true });
      }
      this.waiting.push(entry);
    });
  }

  private makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) {
        if (next.signal && next.onAbort)
          next.signal.removeEventListener("abort", next.onAbort);
        next.resolve(this.makeRelease());
      } else {
        this.active -= 1;
      }
    };
  }
}

export function makeServerOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Required<Pick<McpServerOptions, "baseUrl" | "timeoutMs">> {
  return {
    baseUrl: env.CTV_MCP_SERVER_URL ?? "http://127.0.0.1:4317",
    timeoutMs: readPositiveInteger(env.CTV_MCP_TIMEOUT_MS, 30000, 1000, 300000),
  };
}

export class TrajectoryApiClient {
  private readonly beforeRequest?: (signal: AbortSignal) => Promise<void>;
  private readonly baseUrl: URL;
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;
  private readonly limiter: RequestLimiter;

  constructor(options: McpServerOptions = {}) {
    this.beforeRequest = options.beforeRequest;
    const env = makeServerOptionsFromEnv();
    this.baseUrl = validateBaseUrl(options.baseUrl ?? env.baseUrl);
    this.timeoutMs = options.timeoutMs ?? env.timeoutMs;
    if (
      !Number.isInteger(this.timeoutMs) ||
      this.timeoutMs < 1000 ||
      this.timeoutMs > 300000
    ) {
      throw new McpClientError(
        "invalid_timeout",
        "The HTTP timeout must be between 1000 and 300000 milliseconds.",
        "Set CTV_MCP_TIMEOUT_MS within that range.",
      );
    }
    this.fetcher = options.fetcher ?? fetch;
    this.limiter = new RequestLimiter(
      options.maxConcurrent ?? 2,
      options.maxQueue ?? 16,
    );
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
    return this.get("/api/mcp/sessions", params, SessionListSchema, signal);
  }

  overview(sessionRef: string, maxBytes: number, signal?: AbortSignal) {
    this.validateRef(sessionRef);
    return this.get(
      `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
      new URLSearchParams({ view: "overview", maxBytes: String(maxBytes) }),
      OverviewSchema,
      signal,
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
    return this.get(
      `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
      withTypeFilters(
        new URLSearchParams({
          view: "page",
          revision,
          line: String(line),
          limit: String(limit),
          maxBytes: String(maxBytes),
        }),
        filters,
      ),
      RolloutPageSchema,
      signal,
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
    return this.get(
      `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
      new URLSearchParams({
        view: "raw",
        revision,
        line: String(line),
        offset: String(offset),
        maxBytes: String(maxBytes),
      }),
      RolloutRawSchema,
      signal,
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
    return this.get(
      `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
      withTypeFilters(
        new URLSearchParams({
          view: "search",
          revision,
          q,
          afterLine: String(afterLine),
        }),
        filters,
      ),
      RolloutSearchSchema,
      signal,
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
    return this.get(
      `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
      params,
      SqlitePageSchema,
      signal,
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
    return this.get(
      `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
      new URLSearchParams({
        view: "sqlite-value",
        table,
        revision,
        rowRef,
        column,
        offset: String(offset),
        maxBytes: String(maxBytes),
      }),
      SqliteValueSchema,
      signal,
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
    return this.get(
      `/api/mcp/sessions/${encodeURIComponent(sessionRef)}`,
      withTypeFilters(
        new URLSearchParams({
          view: "history-search",
          table: "thread_items",
          revision,
          q,
          afterIndex: String(afterIndex),
        }),
        filters,
      ),
      HistorySearchSchema,
      signal,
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

  private async get<T>(
    path: string,
    params: URLSearchParams,
    schema: z.ZodType<T>,
    callerSignal?: AbortSignal,
  ): Promise<T> {
    const serverUrl = new URL(path, this.baseUrl);
    serverUrl.search = params.toString();
    const usePost =
      Buffer.byteLength(serverUrl.href, "utf8") > GET_URL_LIMIT_BYTES;
    let sessionRef: string | undefined;
    if (path !== "/api/mcp/sessions") {
      const match = /^\/api\/mcp\/sessions\/([A-Za-z0-9_-]+)$/.exec(path);
      if (!match)
        throw new McpClientError(
          "internal_error",
          "The MCP client constructed an unsupported analysis route.",
          "Retry after updating the MCP package.",
        );
      sessionRef = match[1];
    }
    let requestUrl = serverUrl;
    let method: "GET" | "POST" = "GET";
    let requestBody: string | undefined;
    if (usePost) {
      const body: { sessionRef?: string; params: Record<string, string> } = {
        ...(sessionRef === undefined ? {} : { sessionRef }),
        params: Object.fromEntries(params.entries()),
      };
      requestBody = JSON.stringify(body);
      if (Buffer.byteLength(requestBody, "utf8") > POST_BODY_LIMIT_BYTES) {
        throw new McpClientError(
          "request_too_large",
          "The encoded read parameters exceed the 512 KiB local request limit.",
          "Split the read into smaller pages or shorten the filter/column value.",
        );
      }
      requestUrl = new URL("/api/mcp/query", this.baseUrl);
      method = "POST";
    }
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : timeoutSignal;
    const release = await this.limiter.acquire(signal, this.timeoutMs);
    try {
      await this.beforeRequest?.(signal);
      if (signal.aborted) throw abortFailure(signal, this.timeoutMs);
      let response: Response;
      try {
        response = await this.fetcher(requestUrl, {
          method,
          redirect: "error",
          signal,
          headers: usePost
            ? { accept: "application/json", "content-type": "application/json" }
            : { accept: "application/json" },
          ...(requestBody === undefined ? {} : { body: requestBody }),
        });
      } catch (error) {
        if (signal.aborted) throw abortFailure(signal, this.timeoutMs);
        const message =
          error instanceof Error ? error.message : "HTTP request failed";
        const redirected =
          /redirect/i.test(message) ||
          (error instanceof Error && /redirect/i.test(String(error.cause)));
        throw new McpClientError(
          redirected ? "redirect_rejected" : "server_unavailable",
          redirected
            ? "The loopback server attempted an HTTP redirect, which the MCP client rejected."
            : "The local trajectory HTTP server could not be reached.",
          redirected
            ? "Use the server's direct http://127.0.0.1 endpoint."
            : "Start the trajectory server on loopback, then retry.",
        );
      }
      if (
        response.url &&
        new URL(response.url).origin !== this.baseUrl.origin
      ) {
        throw new McpClientError(
          "redirect_rejected",
          "The response came from a different origin; the MCP client rejected it.",
          "Use the server's direct http://127.0.0.1 endpoint.",
        );
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        if (signal.aborted) throw abortFailure(signal, this.timeoutMs);
        if (!(error instanceof SyntaxError)) {
          throw new McpClientError(
            "server_read_error",
            "The local server response ended before it could be read.",
            "Retry the request; if this repeats, restart the trajectory server.",
          );
        }
      }
      if (!response.ok) {
        const parsedError = ApiErrorSchema.safeParse(body);
        const code =
          parsedError.success && SAFE_CODE.test(parsedError.data.code)
            ? parsedError.data.code
            : this.statusCode(response.status);
        const message = parsedError.success
          ? parsedError.data.error
          : `The trajectory server returned HTTP ${response.status}.`;
        const details = parsedError.success
          ? parsedError.data.details
          : undefined;
        throw new McpClientError(
          code,
          message,
          this.recoveryFor(code),
          details,
        );
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        throw new McpClientError(
          "invalid_server_response",
          "The trajectory server response did not match the expected API shape.",
          "Update the server and MCP packages together, then retry.",
          {
            issues: parsed.error.issues
              .slice(0, 8)
              .map(({ path, message }) => ({ path, message })),
          },
        );
      }
      return parsed.data;
    } finally {
      release();
    }
  }

  private statusCode(status: number): string {
    if (status === 400) return "invalid_input";
    if (status === 404) return "not_found";
    if (status === 409) return "stale_revision";
    if (status === 503) return "source_unavailable";
    return "server_error";
  }

  private recoveryFor(code: string): string {
    switch (code) {
      case "invalid_input":
        return "Check this tool's inputSchema and use only declared arguments with their documented source revisions and positions.";
      case "invalid_cursor":
        return "Discard the cursor and restart the affected read without cursor, preserving the intended filters. Do not retry the same invalid cursor.";
      case "not_found":
        return "Call list_sessions to select a session that is currently discovered.";
      case "stale_revision":
        return "Refresh get_session, select the new revision for the affected JSONL source or SQLite table, discard old SQLite cursors/rowRefs and restart that read/search. Do not mix old positions with the new snapshot.";
      case "source_unavailable":
        return "Check the source status in get_session; JSONL may still be available if SQLite is not.";
      case "budget_too_small":
        return "If this tool exposes maxBytes, increase it within 2048–65536; if it exposes limit, reduce it. Do not add undeclared parameters to search tools.";
      case "request_too_large":
        return "Split the read into smaller pages or shorten the filter/column value.";
      case "busy":
        return "Retry after the local database read finishes.";
      default:
        return "Check that the local trajectory server is running and retry.";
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

export function validateMaxBytes(value: number): number {
  if (!Number.isInteger(value) || value < MIN_BYTES || value > MAX_BYTES) {
    throw new McpClientError(
      "invalid_input",
      `maxBytes must be between ${MIN_BYTES} and ${MAX_BYTES}.`,
      "Set maxBytes within the documented range.",
    );
  }
  return value;
}
