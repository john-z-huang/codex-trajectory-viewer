import { realpath } from "node:fs/promises";
import path from "node:path";
import { withSQLiteSnapshot } from "../sqlite-snapshot.js";
import { DATABASES, historyPageNumber, sessionIds } from "./catalog.js";
import { readDatabase } from "./database.js";
import { reportDatabaseError, safeDatabaseError } from "./errors.js";
import type {
  DatabaseSnapshot,
  HistorySearchResult,
  SnapshotResult,
  SupplementRequest,
  SupplementSource,
} from "./model.js";
import {
  decodeSnapshot,
  encodeSnapshot,
  SupplementRevisionError,
} from "./revision.js";

type DatabaseDefinition = (typeof DATABASES)[number];
interface SourceReadContext {
  request: SupplementRequest;
  ids: string[];
  page: number;
}

function unavailableSource(database: string, error: string): SupplementSource {
  return { database, available: false, tables: [], error };
}

function retainedError(
  filename: string,
  error: string,
  request: SupplementRequest,
): SupplementSource {
  if (error === "database not present")
    request.logger?.sourceState(filename, "missing", "sqlite_unavailable");
  else request.logger?.sourceState(filename, "degraded", "sqlite_unavailable");
  return unavailableSource(filename, error);
}

async function readSnapshotSource(
  definition: DatabaseDefinition,
  snapshot: DatabaseSnapshot,
  context: SourceReadContext,
): Promise<SupplementSource> {
  const { filename, tables } = definition;
  const { request, ids, page } = context;
  const expected = request.revision !== undefined;
  if (expected && snapshot.error !== undefined)
    return retainedError(filename, snapshot.error, request);
  try {
    const { value: result } = await withSQLiteSnapshot(
      filename,
      request.snapshotOptions,
      (copyPath, identity) => {
        if (expected && snapshot.identity !== identity.token)
          throw new SupplementRevisionError();
        snapshot.identity = identity.token;
        const history = filename === "thread_history_1.sqlite";
        return readDatabase(copyPath, {
          tableNames: tables,
          includeChildren:
            request.includeChildren && filename === "state_5.sqlite",
          wantedIds: ids,
          historyPage: page,
          snapshot: history ? { state: snapshot, expected } : undefined,
          search: history ? request.historySearch : undefined,
          databaseName: filename,
          logger: request.logger,
        });
      },
    );
    if (!result.available)
      snapshot.error = result.error ?? "database unavailable";
    return { database: filename, ...result };
  } catch (error: unknown) {
    if (error instanceof SupplementRevisionError || expected)
      throw new SupplementRevisionError();
    reportDatabaseError(request.logger, filename, error);
    snapshot.error = safeDatabaseError(error);
    return unavailableSource(filename, snapshot.error);
  }
}

export async function readSupplementSnapshot(
  request: SupplementRequest,
): Promise<SnapshotResult> {
  const page = historyPageNumber(request.historyPage);
  const home = await realpath(request.sqliteHome).catch(() =>
    path.resolve(request.sqliteHome),
  );
  const ids = sessionIds(request.session);
  const snapshots =
    request.revision === undefined
      ? DATABASES.map((): DatabaseSnapshot => ({ tables: {} }))
      : decodeSnapshot(request.revision, home, ids);
  const supplement: SupplementSource[] = [];
  for (const [index, definition] of DATABASES.entries()) {
    // 历史导航沿用原窗口，只校验历史库，不重新读取可变的线程与目标元数据。
    if (
      request.revision !== undefined &&
      definition.filename !== "thread_history_1.sqlite"
    )
      continue;
    supplement.push(
      await readSnapshotSource(definition, snapshots[index], {
        request,
        ids,
        page,
      }),
    );
  }
  return {
    supplement,
    supplementRevision:
      request.revision ?? encodeSnapshot(home, ids, snapshots),
  };
}

async function readCurrentSource(
  definition: DatabaseDefinition,
  context: SourceReadContext,
): Promise<SupplementSource> {
  const { filename, tables } = definition;
  const { request, ids, page } = context;
  try {
    const { value } = await withSQLiteSnapshot(
      filename,
      request.snapshotOptions,
      (copyPath) =>
        readDatabase(copyPath, {
          tableNames: tables,
          wantedIds: ids,
          historyPage: page,
          databaseName: filename,
          logger: request.logger,
        }),
    );
    return { database: filename, ...value };
  } catch (error: unknown) {
    reportDatabaseError(request.logger, filename, error);
    return unavailableSource(filename, safeDatabaseError(error));
  }
}

export async function readSupplement(
  request: SupplementRequest,
): Promise<SupplementSource[]> {
  const context = {
    request,
    ids: sessionIds(request.session),
    page: historyPageNumber(request.historyPage),
  };
  const sources: SupplementSource[] = [];
  for (const definition of DATABASES)
    sources.push(await readCurrentSource(definition, context));
  return sources;
}

function historySearchResult(
  supplement: SupplementSource[],
): HistorySearchResult {
  const history =
    supplement.find(
      (source) => source.database === "thread_history_1.sqlite",
    ) ??
    unavailableSource("thread_history_1.sqlite", "SQLite 历史对话不可用。");
  const items = history.tables.find((table) => table.table === "thread_items");
  if (!history.available || !items?.available || items.reason)
    throw new Error(
      history.error ?? items?.reason ?? "SQLite 历史对话不可用。",
    );
  return history.search ?? { rowIndex: null, page: null, totalRows: 0 };
}

export async function searchHistory(
  request: SupplementRequest,
  query: string,
  afterIndex: number,
): Promise<HistorySearchResult> {
  if (
    !query ||
    query.length > 256 ||
    !Number.isSafeInteger(afterIndex) ||
    afterIndex < 0
  ) {
    throw new Error(
      "SQLite 查找文本需为 1 到 256 个 UTF-16 代码单元，起点需为非负安全整数。",
    );
  }
  const { supplement } = await readSupplementSnapshot({
    ...request,
    historySearch: { query, afterIndex },
  });
  return historySearchResult(supplement);
}
