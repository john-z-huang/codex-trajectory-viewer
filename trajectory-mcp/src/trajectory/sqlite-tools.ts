import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TrajectoryApiClient } from "./api-client.js";
import { McpClientError } from "../shared/errors.js";
import {
  ReadSqliteInput,
  ReadSqliteOutput,
  type ReadSqliteArgs,
  HistorySearchInput,
  SearchHistoryOutput,
  type HistorySearchArgs,
  ReadSqliteValueInput,
  ReadSqliteValueOutput,
  type ReadSqliteValueArgs,
} from "./tool-schemas.js";
import { errorResult } from "../shared/tool-results.js";
import {
  DEFAULT_MAX_BYTES,
  validateMaxBytes as maxBytesOrThrow,
} from "../shared/response-budget.js";
import { serverBudget, createToolResult } from "./payload-budget.js";
import { requireFilterSupport } from "./type-filters.js";
async function readSqlite(
  client: TrajectoryApiClient,
  args: ReadSqliteArgs,
  signal: AbortSignal,
) {
  try {
    const maxBytes = maxBytesOrThrow(args.maxBytes);
    const data = await client.sqlitePage(
      args.sessionRef,
      args.table,
      args.revision,
      args.cursor,
      args.limit,
      serverBudget(maxBytes),
      signal,
      args,
    );
    requireFilterSupport(data, args);
    return createToolResult(
      { ...data, sessionRef: args.sessionRef, valuesMayBeTruncated: true },
      maxBytes,
    );
  } catch (error) {
    return errorResult(error, args.maxBytes);
  }
}

async function searchHistory(
  client: TrajectoryApiClient,
  args: HistorySearchArgs,
  signal: AbortSignal,
) {
  try {
    const data = await client.historySearch(
      args.sessionRef,
      args.revision,
      args.q,
      args.afterIndex,
      signal,
      args,
    );
    requireFilterSupport(data, args);
    if (
      data.filters !== undefined &&
      (data.nextAfterIndex === undefined ||
        (!data.done && data.nextAfterIndex <= args.afterIndex))
    ) {
      throw new McpClientError(
        "invalid_server_response",
        "The filtered history search did not return a progressing continuation.",
        "Update the server and MCP packages together, then restart the search.",
      );
    }
    return createToolResult(
      { ...data, sessionRef: args.sessionRef, afterIndex: args.afterIndex },
      DEFAULT_MAX_BYTES,
    );
  } catch (error) {
    return errorResult(error, DEFAULT_MAX_BYTES);
  }
}

async function readSqliteValue(
  client: TrajectoryApiClient,
  args: ReadSqliteValueArgs,
  signal: AbortSignal,
) {
  try {
    const maxBytes = maxBytesOrThrow(args.maxBytes);
    const data = await client.sqliteValue(
      args.sessionRef,
      args.table,
      args.revision,
      args.rowRef,
      args.column,
      args.offset,
      serverBudget(maxBytes),
      signal,
    );
    const chunkBytes =
      data.encoding === "base64"
        ? Buffer.from(data.chunk, "base64").byteLength
        : Buffer.byteLength(data.chunk, "utf8");
    if (
      !data.done &&
      (chunkBytes === 0 ||
        data.nextOffset <= data.offset ||
        data.nextOffset - data.offset !== chunkBytes)
    ) {
      throw new McpClientError(
        "zero_progress",
        "The trajectory server returned a SQLite value chunk without advancing its source offset.",
        "Retry from get_session's current table revision.",
      );
    }
    return createToolResult({ ...data, sessionRef: args.sessionRef }, maxBytes);
  } catch (error) {
    return errorResult(error, args.maxBytes);
  }
}

function registerReadSqlite(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  server.registerTool(
    "read_sqlite",
    {
      title: "Read SQLite rows",
      description:
        "Read a fixed table using its revision in get_session.sqlite[]. A search hit's readCursor can start at that row. Continue nextCursor with the same revision/effective filters, including empty filtered windows (500-row scan limit). fieldsComplete=false continues fields of the same original rowIndex: merge by field name, do not drop repeated rowIndex. Only thread_items accepts type filters. Fields provide names/rowRef for read_sqlite_value.",
      inputSchema: ReadSqliteInput,
      outputSchema: ReadSqliteOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => readSqlite(client, args, extra.signal),
  );
}

function registerHistorySearch(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  server.registerTool(
    "search_sqlite_history",
    {
      title: "Search SQLite history",
      description:
        "Search text fields of thread_items with its sqlite[] table revision, case-sensitive literal q and optional type filters; no wrapping. Process a hit even if done=true: when readCursor is present, pass it as read_sqlite.cursor with table=thread_items and the same revision/filters to fetch the hit directly. Continue searching with nextAfterIndex (or rowIndex when absent) as afterIndex; a filtered null hit with done=false still needs continuation. Never use rowIndex as rowRef.",
      inputSchema: HistorySearchInput,
      outputSchema: SearchHistoryOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => searchHistory(client, args, extra.signal),
  );
}

function registerReadSqliteValue(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  server.registerTool(
    "read_sqlite_value",
    {
      title: "Read full SQLite field value",
      description:
        "Read a field using read_sqlite's rowRef and exact field name as column, with the matching session/table revision from get_session.sqlite[]. Feed back nextOffset until done; offsets count source bytes, including decoded bytes for base64. Append UTF-8 chunks as text. Decode each base64 chunk separately, then concatenate bytes. No type filters apply. Fetch only fields whose previews are insufficient.",
      inputSchema: ReadSqliteValueInput,
      outputSchema: ReadSqliteValueOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => readSqliteValue(client, args, extra.signal),
  );
}

export function registerSqliteTools(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  registerReadSqlite(server, client);
  registerHistorySearch(server, client);
  registerReadSqliteValue(server, client);
}
