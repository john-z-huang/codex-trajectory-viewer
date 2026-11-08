import type { SQLOutputValue } from "node:sqlite";
import type { JsonRecord } from "../types.js";
import type { SessionIdentity } from "./model.js";

export const DATABASES = [
  { filename: "state_5.sqlite", tables: ["threads"] },
  {
    filename: "thread_history_1.sqlite",
    tables: ["thread_turns", "thread_items"],
  },
  { filename: "goals_1.sqlite", tables: ["thread_goals"] },
] as const;
export const THREAD_KEYS: readonly string[] = [
  "thread_id",
  "threadId",
  "thread_id_str",
  "thread_uuid",
];
export const ID_KEYS: readonly string[] = ["id", ...THREAD_KEYS];
export const HISTORY_PAGE_SIZE = 50;
const MAX_HISTORY_PAGE = Math.floor(
  Number.MAX_SAFE_INTEGER / HISTORY_PAGE_SIZE,
);

export function historyPageNumber(page = 1): number {
  if (!Number.isSafeInteger(page)) return 1;
  return Math.min(MAX_HISTORY_PAGE, Math.max(1, page));
}

export function sessionIds(session: SessionIdentity): string[] {
  return [
    ...new Set(
      [session.sessionId, session.threadId].filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0,
      ),
    ),
  ];
}

function jsonValue(value: SQLOutputValue): JsonRecord[string] {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return Array.from(value);
  return value;
}

export function jsonSafe(row: Record<string, SQLOutputValue>): JsonRecord {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, jsonValue(value)]),
  );
}

export function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}
