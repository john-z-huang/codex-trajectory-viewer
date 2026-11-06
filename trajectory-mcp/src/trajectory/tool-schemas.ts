import {
  DEFAULT_MAX_BYTES,
  MIN_MAX_BYTES,
  MAX_MAX_BYTES,
} from "../shared/response-budget.js";
import { z } from "zod";
import {
  filterResponseFields,
  jsonlFilterFields,
  sqliteFilterFields,
} from "./type-filters.js";
import {
  HistorySearchSchema,
  OverviewSchema,
  RolloutRawSchema,
  SessionListSchema,
  SqlitePageSchema,
  SqliteTableSchema,
  SqliteValueSchema,
} from "./schemas.js";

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

export const ListInput = z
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

export const GetInput = z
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

export const ReadRolloutInput = z
  .object({
    ...jsonlFilterFields,
    sessionRef: sessionRefField,
    revision: rolloutRevisionField,
    line: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(1),
    limit: z.number().int().min(1).max(32).default(8),
    maxBytes: budgetField,
  })
  .strict();

export const SearchRolloutInput = z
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

export const ReadRawInput = z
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

export const ReadSqliteInput = z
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

export const HistorySearchInput = z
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

export const ReadSqliteValueInput = z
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

export const ListOutput = z
  .object({ source: z.literal("sessions") })
  .extend(SessionListSchema.shape)
  .passthrough();

export const OverviewOutput = z
  .object({ source: z.literal("session_overview") })
  .extend(OverviewSchema.shape)
  .passthrough();

export const RolloutLineOutput = z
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

export const ReadRolloutOutput = z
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

export const SearchRolloutOutput = z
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

export const ReadRawOutput = z
  .object({
    source: z.literal("jsonl"),
    sessionRef: z.string(),
    truncatedForMcpBudget: z.boolean().optional(),
  })
  .extend(RolloutRawSchema.shape)
  .passthrough();

export const ReadSqliteOutput = z
  .object({ sessionRef: z.string(), valuesMayBeTruncated: z.boolean() })
  .extend(SqlitePageSchema.shape)
  .passthrough();

export const SearchHistoryOutput = z
  .object({
    sessionRef: z.string(),
    afterIndex: z.number().int().nonnegative(),
  })
  .extend(HistorySearchSchema.shape)
  .passthrough();

export const ReadSqliteValueOutput = z
  .object({
    sessionRef: z.string(),
    truncatedForMcpBudget: z.boolean().optional(),
  })
  .extend(SqliteValueSchema.shape)
  .passthrough();
export type ListArgs = z.infer<typeof ListInput>;
export type GetArgs = z.infer<typeof GetInput>;
export type ReadRolloutArgs = z.infer<typeof ReadRolloutInput>;
export type SearchRolloutArgs = z.infer<typeof SearchRolloutInput>;
export type ReadRawArgs = z.infer<typeof ReadRawInput>;
export type ReadSqliteArgs = z.infer<typeof ReadSqliteInput>;
export type HistorySearchArgs = z.infer<typeof HistorySearchInput>;
export type ReadSqliteValueArgs = z.infer<typeof ReadSqliteValueInput>;
