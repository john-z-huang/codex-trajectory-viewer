import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TrajectoryApiClient } from "./api-client.js";
import { McpClientError } from "../shared/errors.js";
import {
  ListInput,
  ListOutput,
  type ListArgs,
  GetInput,
  OverviewOutput,
  type GetArgs,
} from "./tool-schemas.js";
import { errorResult } from "../shared/tool-results.js";
import {
  DEFAULT_MAX_BYTES,
  validateMaxBytes as maxBytesOrThrow,
} from "../shared/response-budget.js";
import { serverBudget, createToolResult } from "./payload-budget.js";
async function listSessions(
  client: TrajectoryApiClient,
  args: ListArgs,
  signal: AbortSignal,
) {
  try {
    const maxBytes = maxBytesOrThrow(args.maxBytes);
    const data = await client.listSessions(
      { ...args, maxBytes: serverBudget(maxBytes) },
      signal,
    );
    return createToolResult({ source: "sessions", ...data }, maxBytes);
  } catch (error) {
    return errorResult(error, args.maxBytes ?? DEFAULT_MAX_BYTES);
  }
}

async function getSession(
  client: TrajectoryApiClient,
  args: GetArgs,
  signal: AbortSignal,
) {
  const maxBytes = args.maxBytes ?? DEFAULT_MAX_BYTES;
  try {
    const budget = maxBytesOrThrow(maxBytes);
    const sessionRef =
      args.sessionRef ||
      (await resolveNaturalSession(
        client,
        { sessionId: args.sessionId, maxBytes: serverBudget(budget) },
        signal,
      ));
    const overview = await client.overview(
      sessionRef,
      serverBudget(budget),
      signal,
    );
    return createToolResult(
      { source: "session_overview", ...overview },
      budget,
    );
  } catch (error) {
    return errorResult(error, maxBytes);
  }
}

async function resolveNaturalSession(
  client: TrajectoryApiClient,
  query: { sessionId?: string; maxBytes: number },
  signal: AbortSignal,
): Promise<string> {
  const matches = await client.listSessions({ ...query, limit: 10 }, signal);
  const exact = matches.sessions.filter(
    (session) => session.sessionId === query.sessionId,
  );
  const first = exact[0];
  if (matches.total === 0 || !first)
    throw new McpClientError(
      "not_found",
      "No discovered session has that exact sessionId.",
      "Call list_sessions to inspect currently discovered sessions.",
    );
  if (matches.total > 1 || exact.length > 1)
    throw new McpClientError(
      "ambiguous_session",
      "The natural sessionId matches more than one discovered rollout.",
      "Paginate list_sessions with that exact sessionId if candidates are incomplete. Select by recorded metadata and call get_session with the chosen sessionRef.",
      {
        candidates: exact
          .slice(0, 10)
          .map(({ sessionRef, sessionId, title, cwd, archived }) => ({
            sessionRef,
            sessionId,
            title,
            cwd,
            archived,
          })),
        candidateCount: matches.total,
      },
    );
  return first.sessionRef;
}

function registerList(server: McpServer, client: TrajectoryApiClient): void {
  server.registerTool(
    "list_sessions",
    {
      title: "List Codex sessions",
      description:
        "Discover sessions by natural sessionId, recorded cwd, literal q or archived state. Returns sessions[].sessionRef; continue nextCursor as cursor with unchanged filters. When a natural sessionId is already known, start with get_session instead. To inspect all ambiguous candidates, paginate with that exact sessionId.",
      inputSchema: ListInput,
      outputSchema: ListOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => listSessions(client, args, extra.signal),
  );
}

function registerGet(server: McpServer, client: TrajectoryApiClient): void {
  server.registerTool(
    "get_session",
    {
      title: "Get session overview",
      description:
        "Resolve exactly one natural sessionId or opaque sessionRef. Returns session.sessionRef, rollout.revision for JSONL, and sqlite[] availability/revision per table, plus a bounded subagent overview. Natural IDs must be unique; ambiguous_session candidates may be incomplete, so paginate list_sessions({sessionId}) to inspect all candidates.",
      inputSchema: GetInput,
      outputSchema: OverviewOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (args, extra) => getSession(client, args, extra.signal),
  );
}

export function registerSessionTools(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  registerList(server, client);
  registerGet(server, client);
}
