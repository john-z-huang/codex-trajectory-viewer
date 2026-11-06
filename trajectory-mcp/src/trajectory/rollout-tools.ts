import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TrajectoryApiClient } from "./api-client.js";
import { McpClientError } from "../shared/errors.js";
import {
  ReadRolloutInput,
  ReadRolloutOutput,
  type ReadRolloutArgs,
  SearchRolloutInput,
  SearchRolloutOutput,
  type SearchRolloutArgs,
  ReadRawInput,
  ReadRawOutput,
  type ReadRawArgs,
} from "./tool-schemas.js";
import { errorResult } from "../shared/tool-results.js";
import {
  DEFAULT_MAX_BYTES,
  validateMaxBytes as maxBytesOrThrow,
} from "../shared/response-budget.js";
import { serverBudget, createToolResult } from "./payload-budget.js";
import { requireFilterSupport } from "./type-filters.js";
import { projectLine, rolloutPageLimit } from "./rollout-projection.js";
async function readRollout(
  client: TrajectoryApiClient,
  args: ReadRolloutArgs,
  signal: AbortSignal,
) {
  try {
    const maxBytes = maxBytesOrThrow(args.maxBytes);
    const pageLimit = rolloutPageLimit(args, maxBytes, args.limit);
    const page = await client.rolloutPage(
      args.sessionRef,
      args.revision,
      args.line,
      pageLimit,
      serverBudget(maxBytes),
      signal,
      args,
    );
    requireFilterSupport(page, args);
    return createToolResult(
      {
        source: "jsonl",
        sessionRef: args.sessionRef,
        revision: page.rollout.revision,
        totalLines: page.rollout.totalLines,
        totalBytes: page.rollout.totalBytes,
        startLine: page.rollout.startLine,
        endLine: page.rollout.endLine,
        pageSize: page.rollout.pageSize,
        requestedLimit: args.limit,
        limitReducedForMcpBudget: pageLimit < args.limit,
        pageLimitedByServerBudget:
          page.lines.length < pageLimit &&
          page.nextLine !== null &&
          !page.scan?.scanLimited,
        lines: page.lines.map((line) => projectLine(line)),
        nextLine: page.nextLine,
        ...(page.filters === undefined
          ? {}
          : {
              filters: page.filters,
              scan: page.scan,
              done: page.nextLine === null,
            }),
      },
      maxBytes,
    );
  } catch (error) {
    return errorResult(error, args.maxBytes);
  }
}

async function searchRollout(
  client: TrajectoryApiClient,
  args: SearchRolloutArgs,
  signal: AbortSignal,
) {
  try {
    const data = await client.rolloutSearch(
      args.sessionRef,
      args.revision,
      args.q,
      args.afterLine,
      signal,
      args,
    );
    requireFilterSupport(data, args);
    if (
      data.filters !== undefined &&
      (data.done === undefined ||
        data.nextAfterLine === undefined ||
        (!data.done && data.nextAfterLine <= args.afterLine))
    ) {
      throw new McpClientError(
        "invalid_server_response",
        "The filtered search did not return a progressing continuation.",
        "Update the server and MCP packages together, then restart the search.",
      );
    }
    return createToolResult(
      {
        source: "jsonl",
        sessionRef: args.sessionRef,
        ...data,
        afterLine: args.afterLine,
        done: data.done ?? data.lineNumber === null,
      },
      DEFAULT_MAX_BYTES,
    );
  } catch (error) {
    return errorResult(error, DEFAULT_MAX_BYTES);
  }
}

async function readRaw(
  client: TrajectoryApiClient,
  args: ReadRawArgs,
  signal: AbortSignal,
) {
  try {
    const maxBytes = maxBytesOrThrow(args.maxBytes);
    const data = await client.rolloutRaw(
      args.sessionRef,
      args.revision,
      args.line,
      args.offset,
      serverBudget(maxBytes),
      signal,
    );
    if (
      !data.done &&
      (data.raw.length === 0 ||
        data.nextOffset <= data.offset ||
        data.nextOffset - data.offset !== Buffer.byteLength(data.raw, "utf8"))
    ) {
      throw new McpClientError(
        "zero_progress",
        "The trajectory server returned a raw chunk without advancing its UTF-8 offset.",
        "Retry from get_session's current rollout revision.",
      );
    }
    return createToolResult(
      { source: "jsonl", sessionRef: args.sessionRef, ...data },
      maxBytes,
    );
  } catch (error) {
    return errorResult(error, args.maxBytes);
  }
}

function registerReadRollout(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  server.registerTool(
    "read_rollout",
    {
      title: "Read JSONL rollout lines",
      description:
        "Read JSONL with get_session.rollout.revision and optional conversation type filters. Follow nextLine as line with the same filters until null, including empty scan windows (at most 256 physical lines when filtered). lineNumber stays physical. For raw access, map rawRef.lineNumber to read_raw_line.line and use rawRef.offset with the page's sessionRef/revision. Budget omissions do not change filterType.",
      inputSchema: ReadRolloutInput,
      outputSchema: ReadRolloutOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => readRollout(client, args, extra.signal),
  );
}

function registerSearchRollout(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  server.registerTool(
    "search_rollout",
    {
      title: "Search JSONL rollout",
      description:
        "Find the next case-sensitive literal match in original JSONL using rollout.revision, q and optional type filters; no wrapping. Read the hit with read_rollout at line=lineNumber and the same sessionRef/revision. Process a hit even if done=true. Otherwise continue nextAfterLine (or the hit lineNumber when absent) as afterLine with the same q/filters. Filtered null matches with done=false still need continuation.",
      inputSchema: SearchRolloutInput,
      outputSchema: SearchRolloutOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => searchRollout(client, args, extra.signal),
  );
}

function registerReadRaw(server: McpServer, client: TrajectoryApiClient): void {
  server.registerTool(
    "read_raw_line",
    {
      title: "Read raw JSONL bytes",
      description:
        "Read one original physical JSONL line using rollout.revision and its lineNumber. offset/nextOffset are source UTF-8 byte offsets, not characters. Append returned raw strings and feed back nextOffset until done; type filters do not apply. Prefer page previews first; use maxBytes to control the final result budget.",
      inputSchema: ReadRawInput,
      outputSchema: ReadRawOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => readRaw(client, args, extra.signal),
  );
}

export function registerRolloutTools(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  registerReadRollout(server, client);
  registerSearchRollout(server, client);
  registerReadRaw(server, client);
}
