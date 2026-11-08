import { DatabaseSync } from "node:sqlite";
import type { AppLogger } from "../logger.js";
import type { JsonRecord, Session } from "../types.js";
import {
  withSQLiteSnapshot,
  type SQLiteSnapshotOptions,
} from "../sqlite-snapshot.js";
import { THREAD_KEYS, jsonSafe, quoteIdentifier } from "./catalog.js";
import { closeDatabase } from "./database.js";
import { reportDatabaseError } from "./errors.js";

interface SummaryReadOptions {
  logger?: AppLogger;
  snapshotOptions: SQLiteSnapshotOptions;
}

const SUMMARY_COLUMNS = [
  "name",
  "title",
  "preview",
  "first_user_message",
  "cwd",
  "model",
  "tokens_used",
  "source",
  "archived",
  "updated_at",
  "updated_at_ms",
];

function summaryColumns(
  database: DatabaseSync,
): { key: string; selected: string[] } | undefined {
  const exists = database
    .prepare(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get("threads");
  if (!exists) return undefined;
  const columns = database
    .prepare(`PRAGMA table_info(${quoteIdentifier("threads")})`)
    .all()
    .map((row) => String(row.name));
  const key =
    columns.find((column) => THREAD_KEYS.includes(column)) ??
    columns.find((column) => column === "id");
  if (!key) return undefined;
  const selected = [
    ...new Set([
      key,
      ...SUMMARY_COLUMNS.filter((column) => columns.includes(column)),
    ]),
  ];
  return { key, selected };
}

function readSummaryRows(
  database: DatabaseSync,
  sessions: Session[],
  result: Map<string, JsonRecord>,
): boolean {
  const columns = summaryColumns(database);
  if (!columns) return false;
  const ids = [
    ...new Set(
      sessions
        .map((session) => session.sessionId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  for (let offset = 0; offset < ids.length; offset += 400) {
    const batch = ids.slice(offset, offset + 400);
    const rows = database
      .prepare(
        `SELECT ${columns.selected.map(quoteIdentifier).join(", ")} FROM ${quoteIdentifier("threads")} WHERE ${quoteIdentifier(columns.key)} IN (${batch.map(() => "?").join(",")}) LIMIT 500`,
      )
      .all(...batch);
    for (const row of rows) result.set(String(row[columns.key]), jsonSafe(row));
  }
  return true;
}

function readSummaryCopy(
  copyPath: string,
  sessions: Session[],
  logger?: AppLogger,
): Map<string, JsonRecord> {
  const result = new Map<string, JsonRecord>();
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(copyPath, {
      readOnly: true,
      enableForeignKeyConstraints: false,
    });
    const available = readSummaryRows(database, sessions, result);
    if (available) logger?.sourceState("state_5.sqlite", "available");
    else logger?.sourceState("state_5.sqlite", "degraded", "sqlite_schema");
    return result;
  } catch (error) {
    // 补充来源失败时保留本次已读取结果，不阻断 JSONL 会话摘要。
    reportDatabaseError(logger, "state_5.sqlite", error);
    return result;
  } finally {
    closeDatabase(database);
  }
}

export async function readSummaries(
  sessions: Session[],
  options: SummaryReadOptions,
): Promise<Map<string, JsonRecord>> {
  if (sessions.length === 0) return new Map();
  try {
    const { value } = await withSQLiteSnapshot(
      "state_5.sqlite",
      options.snapshotOptions,
      (copyPath) => readSummaryCopy(copyPath, sessions, options.logger),
    );
    return value;
  } catch (error) {
    reportDatabaseError(options.logger, "state_5.sqlite", error);
    return new Map();
  }
}
