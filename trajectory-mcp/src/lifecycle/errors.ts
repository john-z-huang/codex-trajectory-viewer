import { McpClientError } from "../shared/errors.js";

export function lifecycleFailure(
  code: string,
  message: string,
): McpClientError {
  return new McpClientError(
    code,
    message,
    "Check the local server build and lifecycle status, then retry.",
  );
}
