import { McpClientError } from "./errors.js";
import { asRecord, type JsonRecord } from "./json-record.js";
type AnyRecord = JsonRecord;
export function resultParts(data: AnyRecord) {
  const text = JSON.stringify(data);
  const result = {
    content: [{ type: "text" as const, text }],
    structuredContent: data,
  };
  return { result, size: Buffer.byteLength(JSON.stringify(result), "utf8") };
}

export function errorResponse(data: AnyRecord, maxBytes: number) {
  const text = JSON.stringify(data);
  const result = {
    content: [{ type: "text" as const, text }],
    isError: true as const,
  };
  if (Buffer.byteLength(JSON.stringify(result), "utf8") <= maxBytes)
    return result;
  const error = asRecord(data.error);
  const code = typeof error?.code === "string" ? error.code : "error";
  const compact = {
    error: {
      code,
      message: "The read failed.",
      recovery: "Retry with a larger maxBytes value.",
    },
  };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(compact) }],
    isError: true as const,
  };
}

export function errorResult(error: unknown, maxBytes: number) {
  const clientError =
    error instanceof McpClientError
      ? error
      : new McpClientError(
          "internal_error",
          "The MCP read failed unexpectedly.",
          "Retry the request; if it continues, inspect the trajectory server diagnostics.",
        );
  return errorResponse(
    {
      error: {
        code: clientError.code,
        message: clientError.message,
        recovery: clientError.recovery,
        ...(clientError.details ? { details: clientError.details } : {}),
      },
    },
    maxBytes,
  );
}
