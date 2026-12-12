import { McpClientError } from "../shared/errors.js";
import { z } from "zod";

// Public HTTP/MCP vocabulary mirrors the Web filter tree, without importing UI code.
export const jsonlFilterTypes = [
  "user",
  "user/message",
  "user/event",
  "user/other",
  "assistant",
  "assistant/message",
  "assistant/event",
  "assistant/other",
  "tool-call",
  "tool-call/function",
  "tool-call/custom",
  "tool-call/command",
  "tool-call/mcp",
  "tool-call/other",
  "tool-result",
  "tool-result/function",
  "tool-result/custom",
  "tool-result/command",
  "tool-result/mcp",
  "tool-result/other",
  "event",
  "event/token-usage",
  "event/reasoning",
  "event/lifecycle",
  "event/turn-start",
  "event/item-completed",
  "event/context",
  "event/turn-context",
  "event/compacted",
  "event/retained-context",
  "event/world-state",
  "event/configuration",
  "event/thread-settings",
  "event/additional-tools",
  "event/communication",
  "event/security",
  "event/realtime",
  "event/other",
  "metadata",
  "metadata/session-meta",
  "metadata/session-meta-entry",
  "metadata/other",
  "invalid",
  "empty",
  "oversized",
  "other",
] as const;

export const sqliteFilterTypes = [
  "messages",
  "userMessage",
  "agentMessage",
  "subAgentActivity",
  "reasoning",
  "tools",
  "commandExecution",
  "fileChange",
  "calls",
  "mcpToolCall",
  "dynamicToolCall",
  "functionCallOutput",
  "other",
] as const;

function filterFields(type: z.ZodType<string>) {
  return {
    includeTypes: z
      .array(type)
      .max(64)
      .optional()
      .describe(
        "Allowed conversation type/group keys. Omit=all, []=none. Groups include all descendant leaves.",
      ),
    excludeTypes: z
      .array(type)
      .max(64)
      .optional()
      .describe(
        "Type/group keys to hide; exclusions win. Omit or [] hides nothing.",
      ),
  };
}

export const jsonlFilterFields = filterFields(z.enum(jsonlFilterTypes));
export const sqliteFilterFields = filterFields(z.enum(sqliteFilterTypes));

export interface TypeFilters {
  includeTypes?: string[];
  excludeTypes?: string[];
}

export function withTypeFilters(
  params: URLSearchParams,
  filters?: TypeFilters,
): URLSearchParams {
  for (const key of ["includeTypes", "excludeTypes"] as const) {
    const value = filters?.[key];
    if (value !== undefined) params.set(key, JSON.stringify(value));
  }
  return params;
}

export const AppliedFiltersSchema = z
  .object({
    includeTypes: z.array(z.string()).nullable(),
    excludeTypes: z.array(z.string()),
  })
  .strict();

export const FilterScanSchema = z
  .object({
    scanned: z.number().int().nonnegative(),
    scanLimit: z.number().int().positive(),
    scanLimited: z.boolean(),
  })
  .strict();

export const filterResponseFields = {
  filters: AppliedFiltersSchema.optional(),
  scan: FilterScanSchema.optional(),
};

export function requireFilterSupport(
  data: { filters?: unknown; scan?: unknown },
  filters: TypeFilters,
): void {
  if (
    (filters.includeTypes !== undefined ||
      filters.excludeTypes !== undefined) &&
    (data.filters === undefined || data.scan === undefined)
  ) {
    throw new McpClientError(
      "invalid_server_response",
      "The trajectory server did not acknowledge the requested conversation type filters.",
      "Update the server and MCP packages together; do not treat this response as filtered.",
    );
  }
}
