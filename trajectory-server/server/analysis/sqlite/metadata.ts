/**
 * 以受限 SQL 投影补充会话摘要并容错来源缺失。
 */
import type { DatabaseSync } from "node:sqlite";
import {
  withSQLiteSnapshot,
  type SQLiteSnapshotOptions,
} from "../../sqlite-snapshot.js";
import { AnalysisError, budgetError } from "../protocol.js";
import type { JsonRecord, Session } from "../../types.js";
import { schemaFor } from "./relation.js";
import { quote } from "./model.js";
import { readTransaction } from "./snapshot.js";

const METADATA_COLUMNS = [
  "name",
  "title",
  "preview",
  "first_user_message",
  "cwd",
  "archived",
  "updated_at",
  "updated_at_ms",
];
const SEARCH_COLUMNS = [
  "name",
  "title",
  "preview",
  "first_user_message",
  "cwd",
];
/**
 * 在 SQL 投影内限制摘要字段并舍弃不合适的大值。
 */
function metadataProjection(name: string): string {
  // SQLite 是动态类型：未知/BLOB 值不能先读到 Node 再丢弃。
  if (name === "cwd")
    return `CASE WHEN typeof(${quote(name)}) = 'text' AND length(CAST(${quote(name)} AS BLOB)) <= 65536 THEN ${quote(name)} ELSE NULL END AS ${quote(name)}`;
  return `CASE WHEN typeof(${quote(name)}) = 'text' THEN substr(${quote(name)}, 1, 512) WHEN typeof(${quote(name)}) IN ('integer', 'real') THEN ${quote(name)} ELSE NULL END AS ${quote(name)}`;
}
/**
 * 为允许的会话关联构造只读摘要查询。
 */
function summaryStatement(db: DatabaseSync, query?: string | null) {
  const { columns } = schemaFor(db, "threads");
  const key =
    columns.find((name) =>
      [
        "thread_id",
        "threadId",
        "thread_id_str",
        "thread_uuid",
        "session_id",
      ].includes(name),
    ) ?? columns.find((name) => name === "id");
  if (!key) return undefined;
  const accepted = METADATA_COLUMNS.filter((name) => columns.includes(name));
  const selected = accepted.map(metadataProjection);
  if (columns.includes("cwd"))
    selected.push(
      "CASE WHEN typeof(cwd) = 'text' AND length(CAST(cwd AS BLOB)) > 65536 THEN 1 ELSE 0 END AS __analysis_cwd_too_large",
    );
  const searchColumns = query
    ? accepted.filter((name) => SEARCH_COLUMNS.includes(name))
    : [];
  if (searchColumns.length)
    selected.push(
      `(${searchColumns.map((name) => `(typeof(${quote(name)}) = 'text' AND instr(${quote(name)}, ?) > 0)`).join(" OR ")}) AS __analysis_query_match`,
    );
  return {
    statement: db.prepare(
      `SELECT ${selected.join(", ")} FROM threads WHERE ${quote(key)} = ? LIMIT 1`,
    ),
    parameters: searchColumns.map(() => query ?? ""),
  };
}
/**
 * 执行受限摘要查询并合并线程元数据。
 */
function readSummaries(
  db: DatabaseSync,
  sessions: Session[],
  query?: string | null,
) {
  const selection = summaryStatement(db, query);
  const summaries = new Map<string, JsonRecord>();
  if (!selection) return summaries;
  for (const session of sessions) {
    const row = selection.statement.get(
      ...selection.parameters,
      session.sessionId,
    );
    if (row?.__analysis_cwd_too_large) throw budgetError();
    if (!row) continue;
    delete row.__analysis_cwd_too_large;
    summaries.set(session.sessionId, row);
  }
  return summaries;
}
/**
 * 从固定来源补充元数据，缺失时保留 JSONL 可用性。
 */
export async function readAnalysisThreadSummaries(
  sessions: Session[],
  options: SQLiteSnapshotOptions,
  query?: string | null,
): Promise<Map<string, JsonRecord>> {
  if (!sessions.length) return new Map();
  try {
    return (
      await withSQLiteSnapshot("state_5.sqlite", options, (file) =>
        readTransaction(file, (db) => readSummaries(db, sessions, query)),
      )
    ).value;
  } catch (error) {
    if (error instanceof AnalysisError && error.code === "budget_too_small")
      throw error;
    // 补充元数据不可用时仍允许读取 JSONL 摘要。
    return new Map();
  }
}
