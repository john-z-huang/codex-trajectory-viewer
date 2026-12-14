/**
 * 只在私有 SQLite 副本上校验版本并执行读取事务。
 */
import { DatabaseSync } from "node:sqlite";
import {
  withSQLiteSnapshot,
  type SQLiteSnapshotOptions,
} from "../../sqlite-snapshot.js";
import { AnalysisError, type AnalysisTokens } from "../protocol.js";
import { isJsonRecord, type JsonRecord } from "../../types.js";
import {
  ANALYSIS_TABLES,
  quote,
  stale,
  unavailable,
  type SQLiteScope,
  type SQLiteReadContext,
  type TableState,
  type Relation,
} from "./model.js";
import { relationFor } from "./relation.js";
import { fingerprint, tableState } from "./revision.js";

interface SnapshotRequest {
  scope: SQLiteScope;
  tokens: AnalysisTokens;
  options: SQLiteSnapshotOptions;
}

// 事务只作用于 helper 的私有副本；源数据库和源 SHM 不会被 SQLite 打开。
/**
 * 只在私有副本上执行一致性读取事务并释放连接。
 */
export function readTransaction<T>(
  filePath: string,
  read: (db: DatabaseSync) => T,
): T {
  const db = new DatabaseSync(filePath, {
    readOnly: true,
    enableForeignKeyConstraints: false,
  });
  try {
    db.exec("BEGIN DEFERRED");
    const value = read(db);
    db.exec("COMMIT");
    return value;
  } finally {
    db.close();
  }
}

/**
 * 验证此前表版本的签名和会话绑定。
 */
function previousRevision({
  scope,
  tokens,
}: SnapshotRequest): JsonRecord | undefined {
  if (!scope.revision) return undefined;
  const previous = tokens.read(scope.revision, "stale_revision");
  if (
    previous.k !== "sqlite" ||
    previous.s !== scope.session.id ||
    previous.t !== scope.table
  )
    throw stale();
  return previous;
}

/**
 * 按当前会话与原有父行边界构造关联。
 */
function sessionRelation(
  db: DatabaseSync,
  scope: SQLiteScope,
  previous?: TableState,
): Relation {
  const ids = [
    ...new Set(
      [scope.session.sessionId, scope.session.threadId].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
  try {
    return relationFor({ db, table: scope.table, ids }, previous);
  } catch (error) {
    if (previous) throw stale();
    throw error;
  }
}

/**
 * 在副本事务内建立版本、总数与读取上下文。
 */
function snapshotContext(
  db: DatabaseSync,
  request: SnapshotRequest & { identity: string },
  previous?: JsonRecord,
): SQLiteReadContext {
  const { scope, tokens } = request;
  const old = previous ? tableState(previous.b) : undefined;
  const relation = sessionRelation(db, scope, old);
  const state = fingerprint({ db, table: scope.table, relation }, old);
  const totalRows = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM ${quote(scope.table)} WHERE (${relation.where}) AND ${quote(relation.rowid)} <= ?`,
      )
      .get(...relation.values, BigInt(state.max))?.count ?? 0,
  );
  const revision =
    scope.revision ??
    tokens.sign({
      k: "sqlite",
      s: scope.session.id,
      t: scope.table,
      f: request.identity,
      b: state,
    });
  return {
    database: db,
    relation,
    state,
    totalRows,
    session: scope.session,
    table: scope.table,
    revision,
    tokens,
  };
}

/**
 * 保留稳定读取分类并将其余数据库错误安全降级。
 */
function snapshotFailure(error: unknown): never {
  if (error instanceof AnalysisError) throw error;
  if (isJsonRecord(error) && error.code === "SQLITE_BUSY")
    throw new AnalysisError(503, "busy", "SQLite 数据源繁忙，请稍后重试。");
  throw unavailable();
}

/**
 * 通过既有私有快照机制校验版本并执行读取。
 */
export async function readSQLiteSnapshot<T>(
  request: SnapshotRequest,
  read: (context: SQLiteReadContext) => T,
): Promise<T> {
  const previous = previousRevision(request);
  try {
    const result = await withSQLiteSnapshot(
      ANALYSIS_TABLES[request.scope.table],
      request.options,
      (filePath, identity) => {
        if (previous && previous.f !== identity.token) throw stale();
        return readTransaction(filePath, (db) => {
          return read(
            snapshotContext(
              db,
              { ...request, identity: identity.token },
              previous,
            ),
          );
        });
      },
    );
    return result.value;
  } catch (error) {
    return snapshotFailure(error);
  }
}
