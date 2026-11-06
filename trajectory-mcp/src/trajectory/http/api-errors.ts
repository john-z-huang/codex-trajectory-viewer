import { McpClientError } from "../../shared/errors.js";

export function abortFailure(
  signal: AbortSignal,
  timeoutMs: number,
): McpClientError {
  const timedOut =
    signal.reason instanceof Error && signal.reason.name === "TimeoutError";
  return new McpClientError(
    timedOut ? "server_timeout" : "request_cancelled",
    timedOut
      ? `The trajectory server did not respond within ${timeoutMs} ms.`
      : "The HTTP request was cancelled.",
    timedOut
      ? "Retry the read or increase CTV_MCP_TIMEOUT_MS."
      : "Retry the read when ready.",
  );
}

export function recoveryFor(code: string): string {
  switch (code) {
    case "invalid_input":
      return "Check this tool's inputSchema and use only declared arguments with their documented source revisions and positions.";
    case "invalid_cursor":
      return "Discard the cursor and restart the affected read without cursor, preserving the intended filters. Do not retry the same invalid cursor.";
    case "not_found":
      return "Call list_sessions to select a session that is currently discovered.";
    case "stale_revision":
      return "Refresh get_session, select the new revision for the affected JSONL source or SQLite table, discard old SQLite cursors/rowRefs and restart that read/search. Do not mix old positions with the new snapshot.";
    case "source_unavailable":
      return "Check the source status in get_session; JSONL may still be available if SQLite is not.";
    case "budget_too_small":
      return "If this tool exposes maxBytes, increase it within 2048–65536; if it exposes limit, reduce it. Do not add undeclared parameters to search tools.";
    case "request_too_large":
      return "Split the read into smaller pages or shorten the filter/column value.";
    case "busy":
      return "Retry after the local database read finishes.";
    default:
      return "Check that the local trajectory server is running and retry.";
  }
}

export function statusCode(status: number): string {
  if (status === 400) return "invalid_input";
  if (status === 404) return "not_found";
  if (status === 409) return "stale_revision";
  if (status === 503) return "source_unavailable";
  return "server_error";
}
