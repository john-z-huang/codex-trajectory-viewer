import { DatabaseSync } from "node:sqlite";
import { reportDatabaseError, safeDatabaseError } from "./errors.js";
import type { DatabaseReadOptions, DatabaseReadResult } from "./model.js";
import { SupplementRevisionError } from "./revision.js";
import { childThreads } from "./child-threads.js";
import { readTables } from "./tables.js";

export function closeDatabase(database?: DatabaseSync): void {
  try {
    database?.close();
  } catch {
    // 打开失败或查询失败后的关闭错误不覆盖原始来源状态。
  }
}

function reportAvailable(
  options: DatabaseReadOptions,
  result: DatabaseReadResult,
): void {
  const degraded = result.tables.some(
    (table) => !table.available || Boolean(table.reason),
  );
  options.logger?.sourceState(
    options.databaseName,
    degraded ? "degraded" : "available",
    degraded ? "sqlite_schema" : undefined,
  );
}

export function readDatabase(
  dbPath: string,
  options: DatabaseReadOptions,
): DatabaseReadResult {
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(dbPath, {
      readOnly: true,
      enableForeignKeyConstraints: false,
    });
    // 计数、指纹与分页行共用同一个 WAL 读取视图；只在私有副本打开只读事务。
    database.exec("BEGIN DEFERRED");
    const result = readTables(database, options.tableNames, {
      ...options,
      turnIds: new Set<string>(),
    });
    if (
      options.includeChildren &&
      options.wantedIds[0] &&
      result.tables[0]?.available
    ) {
      const children = childThreads(database, options.wantedIds[0]);
      if (children.length) result.childThreadIds = children;
    }
    database.exec("COMMIT");
    reportAvailable(options, result);
    return result;
  } catch (error: unknown) {
    if (options.snapshot?.expected) throw new SupplementRevisionError();
    reportDatabaseError(options.logger, options.databaseName, error);
    return { available: false, tables: [], error: safeDatabaseError(error) };
  } finally {
    closeDatabase(database);
  }
}
