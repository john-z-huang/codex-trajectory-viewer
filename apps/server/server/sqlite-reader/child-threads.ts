import type { DatabaseSync } from "node:sqlite";
import { quoteIdentifier } from "./catalog.js";
import { readTableSchema } from "./relations.js";

// Only project direct IDs. A thread's records still require a separate,
// authorized history request, and the graph enforces its own total limit.
export function childThreads(database: DatabaseSync, parent: string) {
  const { columns, threadColumn } = readTableSchema(database, "threads");
  if (!threadColumn) return [];
  const predicates: string[] = [];
  if (columns.includes("parent_thread_id"))
    predicates.push("parent_thread_id = ?");
  if (columns.includes("source")) {
    for (const key of ["subagent", "sub_agent", "subAgent"]) {
      predicates.push(
        `CASE WHEN json_valid(source) THEN json_extract(source, '$.${key}.thread_spawn.parent_thread_id') END = ?`,
      );
    }
  }
  if (!predicates.length) return [];
  const id = quoteIdentifier(threadColumn);
  const sql = `SELECT DISTINCT ${id} AS child FROM threads
   WHERE typeof(${id}) = 'text' AND length(${id}) BETWEEN 1 AND 512
   AND (${predicates.join(" OR ")}) ORDER BY ${id} LIMIT 257`;
  return database
    .prepare(sql)
    .all(...predicates.map(() => parent))
    .map((row) => String(row.child));
}
