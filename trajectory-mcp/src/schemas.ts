import { z } from "zod";
import { filterResponseFields } from "./type-filters.js";

export const sqliteTables = [
  "threads",
  "thread_turns",
  "thread_items",
  "thread_goals",
] as const;
export const SqliteTableSchema = z.enum(sqliteTables);
export type SqliteTable = z.infer<typeof SqliteTableSchema>;

const SummarySchema = z
  .object({
    sessionRef: z.string().min(1),
    sessionId: z.string(),
    title: z.string(),
    preview: z.string(),
    cwd: z.string().nullable(),
    archived: z.boolean(),
    timestamp: z.string().nullable(),
    agent: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict();

export const SessionListSchema = z
  .object({
    sessions: z.array(SummarySchema),
    total: z.number().int().nonnegative(),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const OverviewSchema = z
  .object({
    session: SummarySchema,
    rollout: z
      .object({
        revision: z.string().min(1),
        totalLines: z.number().int().nonnegative(),
        totalBytes: z.number().int().nonnegative(),
        summaryComplete: z.boolean(),
        warnings: z.array(z.string()),
      })
      .strict(),
    sqlite: z.array(
      z
        .object({
          database: z.string(),
          table: SqliteTableSchema,
          available: z.boolean(),
          revision: z.string().optional(),
          totalRows: z.number().int().nonnegative().optional(),
          reason: z.string().optional(),
        })
        .strict(),
    ),
    subagents: z.array(SummarySchema),
    subagentsTotal: z.number().int().nonnegative(),
    subagentsComplete: z.boolean(),
  })
  .strict();

export const RolloutPageSchema = z
  .object({
    rollout: z
      .object({
        revision: z.string().min(1),
        totalLines: z.number().int().nonnegative(),
        totalBytes: z.number().int().nonnegative(),
        startLine: z.number().int().nonnegative(),
        endLine: z.number().int().nonnegative(),
        pageSize: z.number().int().nonnegative(),
      })
      .passthrough(),
    lines: z.array(
      z
        .object({
          lineNumber: z.number().int().positive(),
          byteLength: z.number().int().nonnegative(),
          raw: z.string().optional(),
          oversized: z.boolean(),
          filterType: z.string().optional(),
        })
        .strict(),
    ),
    nextLine: z.number().int().positive().nullable(),
    done: z.boolean().optional(),
    ...filterResponseFields,
  })
  .strict();

export const RolloutRawSchema = z
  .object({
    revision: z.string().min(1),
    lineNumber: z.number().int().positive(),
    byteLength: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    nextOffset: z.number().int().nonnegative(),
    done: z.boolean(),
    raw: z.string(),
  })
  .strict();

export const RolloutSearchSchema = z
  .object({
    revision: z.string().min(1),
    lineNumber: z.number().int().positive().nullable(),
    filterType: z.string().optional(),
    done: z.boolean().optional(),
    nextAfterLine: z.number().int().nonnegative().optional(),
    ...filterResponseFields,
  })
  .strict();

const SqliteFieldSchema = z
  .object({
    name: z.string(),
    type: z.enum(["text", "integer", "real", "blob", "null"]),
    byteLength: z.number().int().nonnegative(),
    value: z.union([z.string(), z.number(), z.null()]),
    encoding: z.enum(["utf-8", "base64"]).optional(),
    truncated: z.boolean(),
  })
  .strict();

export const SqlitePageSchema = z
  .object({
    source: z.literal("sqlite"),
    database: z.string(),
    table: SqliteTableSchema,
    revision: z.string().min(1),
    totalRows: z.number().int().nonnegative(),
    rows: z.array(
      z
        .object({
          rowRef: z.string().min(1),
          rowIndex: z.number().int().positive(),
          fields: z.array(SqliteFieldSchema),
          fieldsComplete: z.boolean(),
          filterType: z.string().optional(),
        })
        .strict(),
    ),
    nextCursor: z.string().nullable(),
    ...filterResponseFields,
  })
  .strict();

export const SqliteValueSchema = z
  .object({
    source: z.literal("sqlite"),
    database: z.string(),
    table: SqliteTableSchema,
    revision: z.string().min(1),
    rowRef: z.string().min(1),
    column: z.string(),
    type: z.enum(["text", "integer", "real", "blob", "null"]),
    encoding: z.enum(["utf-8", "base64"]),
    byteLength: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    nextOffset: z.number().int().nonnegative(),
    done: z.boolean(),
    chunk: z.string(),
  })
  .strict();

export const HistorySearchSchema = z
  .object({
    source: z.literal("sqlite"),
    table: z.literal("thread_items"),
    revision: z.string().min(1),
    rowIndex: z.number().int().positive().nullable(),
    readCursor: z.string().min(1).optional(),
    totalRows: z.number().int().nonnegative(),
    done: z.boolean(),
    filterType: z.string().optional(),
    nextAfterIndex: z.number().int().nonnegative().optional(),
    ...filterResponseFields,
  })
  .strict();

export const ApiErrorSchema = z
  .object({
    error: z.string(),
    code: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export type SessionSummary = z.infer<typeof SummarySchema>;
export type SessionList = z.infer<typeof SessionListSchema>;
export type Overview = z.infer<typeof OverviewSchema>;
export type RolloutPage = z.infer<typeof RolloutPageSchema>;
export type RolloutRaw = z.infer<typeof RolloutRawSchema>;
export type RolloutSearch = z.infer<typeof RolloutSearchSchema>;
export type SqlitePage = z.infer<typeof SqlitePageSchema>;
export type SqliteValue = z.infer<typeof SqliteValueSchema>;
export type HistorySearch = z.infer<typeof HistorySearchSchema>;
