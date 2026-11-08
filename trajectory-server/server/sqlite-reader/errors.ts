import type { AppLogger } from "../logger.js";

function errorCode(error: unknown): string {
  if (typeof error !== "object" || error === null || !("code" in error))
    return "";
  return typeof error.code === "string" ? error.code : "";
}

function sqliteErrorCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("errcode" in error))
    return undefined;
  return typeof error.errcode === "number" ? error.errcode : undefined;
}

function isCorrupt(code: string, sqliteCode?: number): boolean {
  return (
    code === "SQLITE_CORRUPT" ||
    code === "SQLITE_NOTADB" ||
    sqliteCode === 11 ||
    sqliteCode === 26
  );
}

function isUnavailable(code: string, sqliteCode?: number): boolean {
  const baseCode = sqliteCode === undefined ? -1 : sqliteCode & 0xff;
  return (
    ["SQLITE_BUSY", "SQLITE_CANTOPEN", "ENOSPC", "EIO"].includes(code) ||
    [5, 6, 14].includes(baseCode)
  );
}

export function reportDatabaseError(
  logger: AppLogger | undefined,
  database: string,
  error: unknown,
): void {
  if (!logger) return;
  const code = errorCode(error);
  const sqliteCode = sqliteErrorCode(error);
  if (code === "ENOENT")
    logger.sourceState(database, "missing", "sqlite_unavailable");
  else if (code === "EACCES" || code === "EPERM")
    logger.sourceState(database, "degraded", "sqlite_permission");
  else if (isCorrupt(code, sqliteCode))
    logger.sourceState(database, "degraded", "sqlite_corrupt");
  else if (isUnavailable(code, sqliteCode))
    logger.sourceState(database, "degraded", "sqlite_unavailable");
  else logger.sourceState(database, "degraded", "sqlite_schema");
}

export function safeDatabaseError(error: unknown): string {
  const code = errorCode(error);
  const sqliteCode = sqliteErrorCode(error);
  if (
    error instanceof Error &&
    error.message === "SQLite source file escapes CODEX_SQLITE_HOME"
  )
    return error.message;
  if (code === "ENOENT") return "database not present";
  if (code === "EACCES" || code === "EPERM")
    return "database access unavailable";
  if (code === "SQLITE_BUSY") return "database changed during snapshot";
  if (isCorrupt(code, sqliteCode)) return "database corrupt";
  return "database unavailable";
}
