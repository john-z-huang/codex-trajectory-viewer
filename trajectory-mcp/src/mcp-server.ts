import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SERVER_INSTRUCTIONS } from "./instructions.js";
import type { ServerLifecycle } from "./server-lifecycle.js";
import {
  filterResponseFields,
  jsonlFilterFields,
  sqliteFilterFields,
  type TypeFilters,
} from "./type-filters.js";
import {
  McpClientError,
  TrajectoryApiClient,
  validateMaxBytes,
} from "./api-client.js";
import {
  HistorySearchSchema,
  OverviewSchema,
  RolloutRawSchema,
  SessionListSchema,
  SqlitePageSchema,
  SqliteTableSchema,
  SqliteValueSchema,
  type RolloutPage,
} from "./schemas.js";

const DEFAULT_MAX_BYTES = 16384;
const MIN_MAX_BYTES = 2048;
const MAX_MAX_BYTES = 65536;

const budgetField = z
  .number()
  .int()
  .min(MIN_MAX_BYTES)
  .max(MAX_MAX_BYTES)
  .default(DEFAULT_MAX_BYTES)
  .describe(
    "Maximum serialized MCP result size in bytes, including structured and text forms (2048–65536; default 16384).",
  );
const revisionField = z
  .string()
  .min(1)
  .max(16384)
  .describe(
    "Source revision returned by get_session. Re-read get_session after a stale_revision error.",
  );
const rolloutRevisionField = revisionField.describe(
  "Use get_session.rollout.revision (JSONL), not a SQLite table revision.",
);
const sqliteRevisionField = revisionField.describe(
  "Use the revision in get_session.sqlite[] for the selected table, not rollout.revision.",
);
const historyRevisionField = revisionField.describe(
  "Use get_session.sqlite[].revision for table thread_items, not rollout.revision.",
);
const sessionRefField = z
  .string()
  .min(1)
  .max(16384)
  .regex(/^[A-Za-z0-9_-]+$/)
  .describe(
    "Opaque get_session.session.sessionRef or list_sessions.sessions[].sessionRef; never a natural sessionId or path.",
  );
const naturalIdFields = {
  sessionRef: sessionRefField
    .optional()
    .describe("Opaque session reference from list_sessions."),
  sessionId: z
    .string()
    .min(1)
    .max(16384)
    .optional()
    .describe(
      "Natural Codex session ID. It must be unique among discovered sessions.",
    ),
};

const ListInput = z
  .object({
    sessionId: z.string().min(1).max(16384).optional(),
    q: z
      .string()
      .max(256)
      .optional()
      .describe("Optional literal search text, up to 256 UTF-16 code units."),
    cwd: z
      .string()
      .max(65536)
      .optional()
      .describe("Exact full cwd path filter from recorded session metadata."),
    archived: z.enum(["all", "only", "exclude"]).default("all"),
    limit: z.number().int().min(1).max(50).default(20),
    cursor: z.string().max(16384).optional(),
    maxBytes: budgetField,
  })
  .strict();

const GetInput = z
  .object({
    ...naturalIdFields,
    maxBytes: budgetField,
  })
  .strict()
  .refine(
    (value) =>
      Number(Boolean(value.sessionRef)) + Number(Boolean(value.sessionId)) ===
      1,
    {
      message: "Provide exactly one of sessionRef or sessionId.",
    },
  );

const ReadRolloutInput = z
  .object({
    ...jsonlFilterFields,
    sessionRef: sessionRefField,
    revision: rolloutRevisionField,
    line: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(1),
    limit: z.number().int().min(1).max(32).default(8),
    maxBytes: budgetField,
  })
  .strict();

const SearchRolloutInput = z
  .object({
    ...jsonlFilterFields,
    sessionRef: sessionRefField,
    revision: rolloutRevisionField,
    q: z
      .string()
      .min(1)
      .max(256)
      .describe("Case-sensitive literal text, 1–256 UTF-16 code units."),
    afterLine: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .default(0),
  })
  .strict();

const ReadRawInput = z
  .object({
    sessionRef: sessionRefField,
    revision: rolloutRevisionField,
    line: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    offset: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .default(0),
    maxBytes: budgetField,
  })
  .strict();

const ReadSqliteInput = z
  .object({
    ...sqliteFilterFields,
    sessionRef: sessionRefField,
    table: SqliteTableSchema,
    revision: sqliteRevisionField,
    cursor: z
      .string()
      .max(16384)
      .optional()
      .describe(
        "Opaque nextCursor from read_sqlite or readCursor from a history search hit. Keep revision and effective filters; omit to restart.",
      ),
    limit: z.number().int().min(1).max(50).default(5),
    maxBytes: budgetField,
  })
  .strict();

const HistorySearchInput = z
  .object({
    ...sqliteFilterFields,
    sessionRef: sessionRefField,
    revision: historyRevisionField,
    q: z
      .string()
      .min(1)
      .max(256)
      .describe("Case-sensitive literal text, 1–256 UTF-16 code units."),
    afterIndex: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .default(0),
  })
  .strict();

const ReadSqliteValueInput = z
  .object({
    sessionRef: sessionRefField,
    table: SqliteTableSchema,
    revision: sqliteRevisionField,
    rowRef: z.string().min(1).max(16384),
    column: z.string().min(1).max(65536),
    offset: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .default(0),
    maxBytes: budgetField,
  })
  .strict();

const ListOutput = z
  .object({ source: z.literal("sessions") })
  .extend(SessionListSchema.shape)
  .passthrough();
const OverviewOutput = z
  .object({ source: z.literal("session_overview") })
  .extend(OverviewSchema.shape)
  .passthrough();
const RolloutLineOutput = z
  .object({
    filterType: z.string().optional(),
    lineNumber: z.number().int().positive(),
    byteLength: z.number().int().nonnegative(),
    kind: z.enum([
      "unknown",
      "event",
      "malformed_json",
      "empty_line",
      "oversized",
    ]),
    rawAvailable: z.boolean(),
    rawRef: z
      .object({
        lineNumber: z.number().int().positive(),
        offset: z.number().int().nonnegative(),
      })
      .strict(),
    raw: z.string().optional(),
    rawOmittedForMcpBudget: z.boolean().optional(),
    oversized: z.boolean().optional(),
    parseError: z.string().optional(),
    jsonType: z.string().optional(),
    recordType: z.string().optional(),
    eventType: z.string().optional(),
    turnId: z.union([z.string(), z.number()]).optional(),
    callId: z.union([z.string(), z.number()]).optional(),
  })
  .strict();
const ReadRolloutOutput = z
  .object({
    ...filterResponseFields,
    done: z.boolean().optional(),
    source: z.literal("jsonl"),
    sessionRef: z.string(),
    revision: z.string(),
    totalLines: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
    startLine: z.number().int().nonnegative(),
    endLine: z.number().int().nonnegative(),
    pageSize: z.number().int().nonnegative(),
    requestedLimit: z.number().int().positive(),
    limitReducedForMcpBudget: z.boolean(),
    pageLimitedByServerBudget: z.boolean(),
    lines: z.array(RolloutLineOutput),
    nextLine: z.number().int().positive().nullable(),
  })
  .strict();
const SearchRolloutOutput = z
  .object({
    ...filterResponseFields,
    filterType: z.string().optional(),
    nextAfterLine: z.number().int().nonnegative().optional(),
    source: z.literal("jsonl"),
    sessionRef: z.string(),
    revision: z.string(),
    lineNumber: z.number().int().positive().nullable(),
    afterLine: z.number().int().nonnegative(),
    done: z.boolean(),
  })
  .strict();
const ReadRawOutput = z
  .object({
    source: z.literal("jsonl"),
    sessionRef: z.string(),
    truncatedForMcpBudget: z.boolean().optional(),
  })
  .extend(RolloutRawSchema.shape)
  .passthrough();
const ReadSqliteOutput = z
  .object({ sessionRef: z.string(), valuesMayBeTruncated: z.boolean() })
  .extend(SqlitePageSchema.shape)
  .passthrough();
const SearchHistoryOutput = z
  .object({
    sessionRef: z.string(),
    afterIndex: z.number().int().nonnegative(),
  })
  .extend(HistorySearchSchema.shape)
  .passthrough();
const ReadSqliteValueOutput = z
  .object({
    sessionRef: z.string(),
    truncatedForMcpBudget: z.boolean().optional(),
  })
  .extend(SqliteValueSchema.shape)
  .passthrough();

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as AnyRecord)
    : undefined;
}

function resultParts(data: AnyRecord) {
  const text = JSON.stringify(data);
  const result = {
    content: [{ type: "text" as const, text }],
    structuredContent: data,
  };
  return { result, size: Buffer.byteLength(JSON.stringify(result), "utf8") };
}

function utf8Prefix(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  let out = "";
  let bytes = 0;
  for (const character of value) {
    const width = Buffer.byteLength(character, "utf8");
    if (bytes + width > maxBytes) break;
    out += character;
    bytes += width;
  }
  return out;
}

function cutBase64(value: string, maxSourceBytes: number): string {
  const maxChars = Math.floor(Math.max(0, maxSourceBytes) / 3) * 4;
  return value.slice(0, maxChars);
}

function shortenPayload(data: AnyRecord): boolean {
  const rawLine = data.raw;
  if (
    typeof rawLine === "string" &&
    rawLine.length > 0 &&
    typeof data.offset === "number" &&
    typeof data.nextOffset === "number"
  ) {
    const shortened = utf8Prefix(
      rawLine,
      Math.max(0, Math.floor(Buffer.byteLength(rawLine, "utf8") / 2)),
    );
    // A successful continuation must move by at least one complete UTF-8 character.
    if (shortened.length === 0 || shortened.length === rawLine.length)
      return false;
    data.raw = shortened;
    data.nextOffset = data.offset + Buffer.byteLength(shortened, "utf8");
    data.done = false;
    data.truncatedForMcpBudget = true;
    return true;
  }
  const chunk = data.chunk;
  if (
    typeof chunk === "string" &&
    chunk.length > 0 &&
    typeof data.offset === "number" &&
    typeof data.nextOffset === "number"
  ) {
    const shortened =
      data.encoding === "base64"
        ? cutBase64(chunk, Math.floor(Buffer.byteLength(chunk, "utf8") / 2))
        : utf8Prefix(chunk, Math.floor(Buffer.byteLength(chunk, "utf8") / 2));
    // Base64 chunks advance in whole decoded bytes; UTF-8 chunks advance by code point.
    if (shortened.length === 0 || shortened.length === chunk.length)
      return false;
    const bytes =
      data.encoding === "base64"
        ? Buffer.from(shortened, "base64").byteLength
        : Buffer.byteLength(shortened, "utf8");
    data.chunk = shortened;
    data.nextOffset = data.offset + bytes;
    data.done = false;
    data.truncatedForMcpBudget = true;
    return true;
  }
  const lines = data.lines;
  if (Array.isArray(lines)) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = asRecord(lines[i]);
      if (line && typeof line.raw === "string") {
        delete line.raw;
        line.rawAvailable = true;
        line.rawOmittedForMcpBudget = true;
        return true;
      }
    }
  }
  const rows = data.rows;
  if (Array.isArray(rows)) {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = asRecord(rows[i]);
      if (!row || !Array.isArray(row.fields)) continue;
      for (let j = row.fields.length - 1; j >= 0; j -= 1) {
        const field = asRecord(row.fields[j]);
        if (
          field &&
          typeof field.value === "string" &&
          field.value.length > 0
        ) {
          const original = field.value;
          const shortened =
            field.encoding === "base64"
              ? cutBase64(
                  original,
                  Math.floor(Buffer.from(original, "base64").byteLength / 2),
                )
              : utf8Prefix(
                  original,
                  Math.floor(Buffer.byteLength(original, "utf8") / 2),
                );
          if (shortened.length === original.length) continue;
          field.value = shortened;
          field.truncated = true;
          return true;
        }
      }
    }
  }
  return false;
}

function createToolResult(data: AnyRecord, maxBytes: number) {
  const candidate = structuredClone(data);
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const parts = resultParts(candidate);
    if (parts.size <= maxBytes) return parts.result;
    const changed = shortenPayload(candidate);
    if (!changed) break;
  }
  return errorResponse(
    {
      error: {
        code: "budget_too_small",
        message:
          "The complete MCP response cannot fit in the requested byte budget while keeping its source pointer and revision.",
        recovery:
          "Increase maxBytes, reduce the page limit, or read a smaller chunk using offset.",
      },
    },
    maxBytes,
  );
}

function errorResponse(data: AnyRecord, maxBytes: number) {
  const text = JSON.stringify(data);
  const result = {
    content: [{ type: "text" as const, text }],
    isError: true as const,
  };
  if (Buffer.byteLength(JSON.stringify(result), "utf8") <= maxBytes)
    return result;
  const error = asRecord(data.error);
  const code = typeof error?.code === "string" ? error.code : "error";
  const compact = {
    error: {
      code,
      message: "The read failed.",
      recovery: "Retry with a larger maxBytes value.",
    },
  };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(compact) }],
    isError: true as const,
  };
}

function errorResult(error: unknown, maxBytes: number) {
  const clientError =
    error instanceof McpClientError
      ? error
      : new McpClientError(
          "internal_error",
          "The MCP read failed unexpectedly.",
          "Retry the request; if it continues, inspect the trajectory server diagnostics.",
        );
  return errorResponse(
    {
      error: {
        code: clientError.code,
        message: clientError.message,
        recovery: clientError.recovery,
        ...(clientError.details ? { details: clientError.details } : {}),
      },
    },
    maxBytes,
  );
}

function serverBudget(mcpBudget: number): number {
  return Math.max(
    MIN_MAX_BYTES,
    Math.min(MAX_MAX_BYTES, Math.floor((mcpBudget - 512) / 3)),
  );
}

function rolloutPageLimit(
  sessionRef: string,
  revision: string,
  maxBytes: number,
  requested: number,
): number {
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

function projectLine(line: RolloutPage["lines"][number]) {
  const projection: AnyRecord = {
    lineNumber: line.lineNumber,
    byteLength: line.byteLength,
    kind: "unknown",
    rawAvailable: true,
    rawRef: { lineNumber: line.lineNumber, offset: 0 },
    ...(line.filterType === undefined ? {} : { filterType: line.filterType }),
  };
  if (line.oversized || line.raw === undefined) {
    projection.kind = "oversized";
    projection.oversized = true;
    return projection;
  }
  projection.raw = line.raw;
  if (line.raw.length === 0) {
    projection.kind = "empty_line";
    return projection;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.raw);
  } catch (error) {
    projection.kind = "malformed_json";
    projection.parseError =
      error instanceof Error ? error.message.slice(0, 160) : "Invalid JSON";
    return projection;
  }
  const record = asRecord(parsed);
  if (!record) {
    projection.kind = "unknown";
    projection.jsonType = Array.isArray(parsed)
      ? "array"
      : parsed === null
        ? "null"
        : typeof parsed;
    return projection;
  }
  const topType = typeof record.type === "string" ? record.type : undefined;
  const payload = asRecord(record.payload);
  let eventType = typeof payload?.type === "string" ? payload.type : undefined;
  if (!eventType && topType === "event_msg" && payload) {
    const metadataKeys = new Set([
      "turn_id",
      "turnId",
      "call_id",
      "callId",
      "thread_id",
      "threadId",
      "id",
    ]);
    eventType = Object.keys(payload).find((key) => !metadataKeys.has(key));
  }
  if (topType || eventType) {
    projection.kind = "event";
    if (topType) projection.recordType = topType;
    if (eventType) projection.eventType = eventType;
    const nested =
      eventType && payload ? asRecord(payload[eventType]) : undefined;
    const turnId =
      record.turn_id ??
      record.turnId ??
      payload?.turn_id ??
      payload?.turnId ??
      nested?.turn_id ??
      nested?.turnId;
    const callId =
      record.call_id ??
      record.callId ??
      record.tool_call_id ??
      payload?.call_id ??
      payload?.callId ??
      nested?.call_id ??
      nested?.callId ??
      nested?.tool_call_id;
    if (typeof turnId === "string" || typeof turnId === "number")
      projection.turnId = turnId;
    if (typeof callId === "string" || typeof callId === "number")
      projection.callId = callId;
    return projection;
  }
  projection.kind = "unknown";
  return projection;
}

function maxBytesOrThrow(value: number): number {
  return validateMaxBytes(value);
}

function requireFilterSupport(
  data: { filters?: unknown; scan?: unknown },
  filters: TypeFilters,
): void {
  if (
    (filters.includeTypes !== undefined ||
      filters.excludeTypes !== undefined) &&
    (data.filters === undefined || data.scan === undefined)
  ) {
    throw new McpClientError(
      "invalid_server_response",
      "The trajectory server did not acknowledge the requested conversation type filters.",
      "Update the server and MCP packages together; do not treat this response as filtered.",
    );
  }
}

export function createMcpServer(
  client = new TrajectoryApiClient(),
  lifecycle?: ServerLifecycle,
): McpServer {
  const server = new McpServer(
    { name: "codex-trajectory-viewer", version: "0.1.0" },
    {
      instructions:
        SERVER_INSTRUCTIONS +
        (lifecycle
          ? "\nThe local analysis server starts lazily on the first data tool. Use status_trajectory_server without starting it, start_trajectory_server to prepare it, or stop_trajectory_server after use. Stop only closes this MCP process's owned child; external servers remain running. A later data tool starts it again. After a restart, call get_session again to refresh source revisions; previous SQLite revisions and cursors are no longer valid."
          : ""),
    },
  );

  if (lifecycle) {
    const outputSchema = z.object({
      source: z.literal("server_lifecycle"),
      state: z.enum(["running", "stopped"]),
      ownership: z.enum(["owned", "external", "none"]),
      managed: z.literal(true),
      baseUrl: z.string(),
    });
    for (const [name, method, description] of [
      [
        "start_trajectory_server",
        "start",
        "Start the compiled trajectory analysis server on loopback, or reuse a compatible existing server. Does not run npm, Web or log services. Data tools also start it lazily.",
      ],
      [
        "status_trajectory_server",
        "status",
        "Check the local trajectory server identity and ownership without starting it or reading session data.",
      ],
      [
        "stop_trajectory_server",
        "stop",
        "Stop only the server child owned by this MCP process. External servers are left running. A later data tool starts the owned server again; refresh get_session and SQLite revisions/cursors after a restart.",
      ],
    ] as const) {
      server.registerTool(
        name,
        {
          description,
          inputSchema: z.object({}).strict(),
          outputSchema,
          annotations: {
            readOnlyHint: method === "status",
            destructiveHint: false,
            openWorldHint: false,
          },
        },
        async () => {
          try {
            return createToolResult(
              { ...(await lifecycle[method]()) },
              DEFAULT_MAX_BYTES,
            );
          } catch (error) {
            return errorResult(error, DEFAULT_MAX_BYTES);
          }
        },
      );
    }
  }

  server.registerTool(
    "list_sessions",
    {
      title: "List Codex sessions",
      description:
        "Discover sessions by natural sessionId, recorded cwd, literal q or archived state. Returns sessions[].sessionRef; continue nextCursor as cursor with unchanged filters. When a natural sessionId is already known, start with get_session instead. To inspect all ambiguous candidates, paginate with that exact sessionId.",
      inputSchema: ListInput,
      outputSchema: ListOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const maxBytes = maxBytesOrThrow(args.maxBytes);
        const data = await client.listSessions(
          { ...args, maxBytes: serverBudget(maxBytes) },
          extra.signal,
        );
        return createToolResult({ source: "sessions", ...data }, maxBytes);
      } catch (error) {
        return errorResult(error, args.maxBytes ?? DEFAULT_MAX_BYTES);
      }
    },
  );

  server.registerTool(
    "get_session",
    {
      title: "Get session overview",
      description:
        "Resolve exactly one natural sessionId or opaque sessionRef. Returns session.sessionRef, rollout.revision for JSONL, and sqlite[] availability/revision per table, plus a bounded subagent overview. Natural IDs must be unique; ambiguous_session candidates may be incomplete, so paginate list_sessions({sessionId}) to inspect all candidates.",
      inputSchema: GetInput,
      outputSchema: OverviewOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      const maxBytes = args.maxBytes ?? DEFAULT_MAX_BYTES;
      try {
        const budget = maxBytesOrThrow(maxBytes);
        if (args.sessionRef) {
          const overview = await client.overview(
            args.sessionRef,
            serverBudget(budget),
            extra.signal,
          );
          return createToolResult(
            { source: "session_overview", ...overview },
            budget,
          );
        }
        const matches = await client.listSessions(
          {
            sessionId: args.sessionId,
            limit: 10,
            maxBytes: serverBudget(budget),
          },
          extra.signal,
        );
        const exact = matches.sessions.filter(
          (session) => session.sessionId === args.sessionId,
        );
        if (matches.total === 0 || exact.length === 0) {
          throw new McpClientError(
            "not_found",
            "No discovered session has that exact sessionId.",
            "Call list_sessions to inspect currently discovered sessions.",
          );
        }
        if (matches.total > 1 || exact.length > 1) {
          throw new McpClientError(
            "ambiguous_session",
            "The natural sessionId matches more than one discovered rollout.",
            "Paginate list_sessions with that exact sessionId if candidates are incomplete. Select by recorded metadata and call get_session with the chosen sessionRef.",
            {
              candidates: exact
                .slice(0, 10)
                .map(({ sessionRef, sessionId, title, cwd, archived }) => ({
                  sessionRef,
                  sessionId,
                  title,
                  cwd,
                  archived,
                })),
              candidateCount: matches.total,
            },
          );
        }
        const overview = await client.overview(
          exact[0]!.sessionRef,
          serverBudget(budget),
          extra.signal,
        );
        return createToolResult(
          { source: "session_overview", ...overview },
          budget,
        );
      } catch (error) {
        return errorResult(error, maxBytes);
      }
    },
  );

  server.registerTool(
    "read_rollout",
    {
      title: "Read JSONL rollout lines",
      description:
        "Read JSONL with get_session.rollout.revision and optional conversation type filters. Follow nextLine as line with the same filters until null, including empty scan windows (at most 256 physical lines when filtered). lineNumber stays physical. For raw access, map rawRef.lineNumber to read_raw_line.line and use rawRef.offset with the page's sessionRef/revision. Budget omissions do not change filterType.",
      inputSchema: ReadRolloutInput,
      outputSchema: ReadRolloutOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const maxBytes = maxBytesOrThrow(args.maxBytes);
        const pageLimit = rolloutPageLimit(
          args.sessionRef,
          args.revision,
          maxBytes,
          args.limit,
        );
        const page = await client.rolloutPage(
          args.sessionRef,
          args.revision,
          args.line,
          pageLimit,
          serverBudget(maxBytes),
          extra.signal,
          args,
        );
        requireFilterSupport(page, args);
        return createToolResult(
          {
            source: "jsonl",
            sessionRef: args.sessionRef,
            revision: page.rollout.revision,
            totalLines: page.rollout.totalLines,
            totalBytes: page.rollout.totalBytes,
            startLine: page.rollout.startLine,
            endLine: page.rollout.endLine,
            pageSize: page.rollout.pageSize,
            requestedLimit: args.limit,
            limitReducedForMcpBudget: pageLimit < args.limit,
            pageLimitedByServerBudget:
              page.lines.length < pageLimit &&
              page.nextLine !== null &&
              !page.scan?.scanLimited,
            lines: page.lines.map((line) => projectLine(line)),
            nextLine: page.nextLine,
            ...(page.filters === undefined
              ? {}
              : {
                  filters: page.filters,
                  scan: page.scan,
                  done: page.nextLine === null,
                }),
          },
          maxBytes,
        );
      } catch (error) {
        return errorResult(error, args.maxBytes);
      }
    },
  );

  server.registerTool(
    "search_rollout",
    {
      title: "Search JSONL rollout",
      description:
        "Find the next case-sensitive literal match in original JSONL using rollout.revision, q and optional type filters; no wrapping. Read the hit with read_rollout at line=lineNumber and the same sessionRef/revision. Process a hit even if done=true. Otherwise continue nextAfterLine (or the hit lineNumber when absent) as afterLine with the same q/filters. Filtered null matches with done=false still need continuation.",
      inputSchema: SearchRolloutInput,
      outputSchema: SearchRolloutOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const data = await client.rolloutSearch(
          args.sessionRef,
          args.revision,
          args.q,
          args.afterLine,
          extra.signal,
          args,
        );
        requireFilterSupport(data, args);
        if (
          data.filters !== undefined &&
          (data.done === undefined ||
            data.nextAfterLine === undefined ||
            (!data.done && data.nextAfterLine <= args.afterLine))
        ) {
          throw new McpClientError(
            "invalid_server_response",
            "The filtered search did not return a progressing continuation.",
            "Update the server and MCP packages together, then restart the search.",
          );
        }
        return createToolResult(
          {
            source: "jsonl",
            sessionRef: args.sessionRef,
            ...data,
            afterLine: args.afterLine,
            done: data.done ?? data.lineNumber === null,
          },
          DEFAULT_MAX_BYTES,
        );
      } catch (error) {
        return errorResult(error, DEFAULT_MAX_BYTES);
      }
    },
  );

  server.registerTool(
    "read_raw_line",
    {
      title: "Read raw JSONL bytes",
      description:
        "Read one original physical JSONL line using rollout.revision and its lineNumber. offset/nextOffset are source UTF-8 byte offsets, not characters. Append returned raw strings and feed back nextOffset until done; type filters do not apply. Prefer page previews first; use maxBytes to control the final result budget.",
      inputSchema: ReadRawInput,
      outputSchema: ReadRawOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const maxBytes = maxBytesOrThrow(args.maxBytes);
        const data = await client.rolloutRaw(
          args.sessionRef,
          args.revision,
          args.line,
          args.offset,
          serverBudget(maxBytes),
          extra.signal,
        );
        if (
          !data.done &&
          (data.raw.length === 0 ||
            data.nextOffset <= data.offset ||
            data.nextOffset - data.offset !==
              Buffer.byteLength(data.raw, "utf8"))
        ) {
          throw new McpClientError(
            "zero_progress",
            "The trajectory server returned a raw chunk without advancing its UTF-8 offset.",
            "Retry from get_session's current rollout revision.",
          );
        }
        return createToolResult(
          { source: "jsonl", sessionRef: args.sessionRef, ...data },
          maxBytes,
        );
      } catch (error) {
        return errorResult(error, args.maxBytes);
      }
    },
  );

  server.registerTool(
    "read_sqlite",
    {
      title: "Read SQLite rows",
      description:
        "Read a fixed table using its revision in get_session.sqlite[]. A search hit's readCursor can start at that row. Continue nextCursor with the same revision/effective filters, including empty filtered windows (500-row scan limit). fieldsComplete=false continues fields of the same original rowIndex: merge by field name, do not drop repeated rowIndex. Only thread_items accepts type filters. Fields provide names/rowRef for read_sqlite_value.",
      inputSchema: ReadSqliteInput,
      outputSchema: ReadSqliteOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const maxBytes = maxBytesOrThrow(args.maxBytes);
        const data = await client.sqlitePage(
          args.sessionRef,
          args.table,
          args.revision,
          args.cursor,
          args.limit,
          serverBudget(maxBytes),
          extra.signal,
          args,
        );
        requireFilterSupport(data, args);
        return createToolResult(
          { ...data, sessionRef: args.sessionRef, valuesMayBeTruncated: true },
          maxBytes,
        );
      } catch (error) {
        return errorResult(error, args.maxBytes);
      }
    },
  );

  server.registerTool(
    "search_sqlite_history",
    {
      title: "Search SQLite history",
      description:
        "Search text fields of thread_items with its sqlite[] table revision, case-sensitive literal q and optional type filters; no wrapping. Process a hit even if done=true: when readCursor is present, pass it as read_sqlite.cursor with table=thread_items and the same revision/filters to fetch the hit directly. Continue searching with nextAfterIndex (or rowIndex when absent) as afterIndex; a filtered null hit with done=false still needs continuation. Never use rowIndex as rowRef.",
      inputSchema: HistorySearchInput,
      outputSchema: SearchHistoryOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const data = await client.historySearch(
          args.sessionRef,
          args.revision,
          args.q,
          args.afterIndex,
          extra.signal,
          args,
        );
        requireFilterSupport(data, args);
        if (
          data.filters !== undefined &&
          (data.nextAfterIndex === undefined ||
            (!data.done && data.nextAfterIndex <= args.afterIndex))
        ) {
          throw new McpClientError(
            "invalid_server_response",
            "The filtered history search did not return a progressing continuation.",
            "Update the server and MCP packages together, then restart the search.",
          );
        }
        return createToolResult(
          { ...data, sessionRef: args.sessionRef, afterIndex: args.afterIndex },
          DEFAULT_MAX_BYTES,
        );
      } catch (error) {
        return errorResult(error, DEFAULT_MAX_BYTES);
      }
    },
  );

  server.registerTool(
    "read_sqlite_value",
    {
      title: "Read full SQLite field value",
      description:
        "Read a field using read_sqlite's rowRef and exact field name as column, with the matching session/table revision from get_session.sqlite[]. Feed back nextOffset until done; offsets count source bytes, including decoded bytes for base64. Append UTF-8 chunks as text. Decode each base64 chunk separately, then concatenate bytes. No type filters apply. Fetch only fields whose previews are insufficient.",
      inputSchema: ReadSqliteValueInput,
      outputSchema: ReadSqliteValueOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const maxBytes = maxBytesOrThrow(args.maxBytes);
        const data = await client.sqliteValue(
          args.sessionRef,
          args.table,
          args.revision,
          args.rowRef,
          args.column,
          args.offset,
          serverBudget(maxBytes),
          extra.signal,
        );
        const chunkBytes =
          data.encoding === "base64"
            ? Buffer.from(data.chunk, "base64").byteLength
            : Buffer.byteLength(data.chunk, "utf8");
        if (
          !data.done &&
          (chunkBytes === 0 ||
            data.nextOffset <= data.offset ||
            data.nextOffset - data.offset !== chunkBytes)
        ) {
          throw new McpClientError(
            "zero_progress",
            "The trajectory server returned a SQLite value chunk without advancing its source offset.",
            "Retry from get_session's current table revision.",
          );
        }
        return createToolResult(
          { ...data, sessionRef: args.sessionRef },
          maxBytes,
        );
      } catch (error) {
        return errorResult(error, args.maxBytes);
      }
    },
  );

  return server;
}

export const createTrajectoryMcpServer = createMcpServer;
