import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ServerLifecycle, LifecycleStatus } from "./lifecycle.js";
import { DEFAULT_MAX_BYTES } from "../shared/response-budget.js";
import {
  resultParts,
  errorResponse,
  errorResult,
} from "../shared/tool-results.js";

const LifecycleOutput = z.object({
  source: z.literal("server_lifecycle"),
  state: z.enum(["running", "stopped"]),
  ownership: z.enum(["owned", "external", "none"]),
  managed: z.literal(true),
  baseUrl: z.string(),
});

function registerStart(server: McpServer, lifecycle: ServerLifecycle): void {
  server.registerTool(
    "start_trajectory_server",
    {
      description:
        "Start the compiled trajectory analysis server on loopback, or reuse a compatible existing server. Does not run npm, Web or log services. Data tools also start it lazily.",
      inputSchema: z.object({}).strict(),
      outputSchema: LifecycleOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        return lifecycleResult(await lifecycle.start());
      } catch (error) {
        return errorResult(error, DEFAULT_MAX_BYTES);
      }
    },
  );
}

function registerStatus(server: McpServer, lifecycle: ServerLifecycle): void {
  server.registerTool(
    "status_trajectory_server",
    {
      description:
        "Check the local trajectory server identity and ownership without starting it or reading session data.",
      inputSchema: z.object({}).strict(),
      outputSchema: LifecycleOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        return lifecycleResult(await lifecycle.status());
      } catch (error) {
        return errorResult(error, DEFAULT_MAX_BYTES);
      }
    },
  );
}

function registerStop(server: McpServer, lifecycle: ServerLifecycle): void {
  server.registerTool(
    "stop_trajectory_server",
    {
      description:
        "Stop only the server child owned by this MCP process. External servers are left running. A later data tool starts the owned server again; refresh get_session and SQLite revisions/cursors after a restart.",
      inputSchema: z.object({}).strict(),
      outputSchema: LifecycleOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        return lifecycleResult(await lifecycle.stop());
      } catch (error) {
        return errorResult(error, DEFAULT_MAX_BYTES);
      }
    },
  );
}

export function registerLifecycleTools(
  server: McpServer,
  lifecycle: ServerLifecycle,
): void {
  registerStart(server, lifecycle);
  registerStatus(server, lifecycle);
  registerStop(server, lifecycle);
}

function lifecycleResult(status: LifecycleStatus) {
  const parts = resultParts({ ...status });
  if (parts.size <= DEFAULT_MAX_BYTES) return parts.result;
  return errorResponse(
    {
      error: {
        code: "budget_too_small",
        message:
          "The complete MCP response cannot fit in the requested byte budget while keeping its source pointer and revision.",
        recovery:
          "Increase maxBytes, reduce the page limit, or read a smaller chunk using offset.",
      },
    },
    DEFAULT_MAX_BYTES,
  );
}
