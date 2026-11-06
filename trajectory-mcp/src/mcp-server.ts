import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  TrajectoryApiClient,
  SERVER_INSTRUCTIONS,
  registerTrajectoryTools,
} from "./trajectory/index.js";
import type { ServerLifecycle } from "./lifecycle/index.js";
import { registerLifecycleTools } from "./lifecycle/index.js";

export function createMcpServer(
  client = new TrajectoryApiClient(),
  lifecycle?: ServerLifecycle,
): McpServer {
  const server = new McpServer(
    { name: "codex-trajectory-viewer", version: "0.1.0" },
    {
      instructions:
        SERVER_INSTRUCTIONS +
        (lifecycle
          ? "\nThe local analysis server starts lazily on the first data tool. Use status_trajectory_server without starting it, start_trajectory_server to prepare it, or stop_trajectory_server after use. Stop only closes this MCP process's owned child; external servers remain running. A later data tool starts it again. After a restart, call get_session again to refresh source revisions; previous SQLite revisions and cursors are no longer valid."
          : ""),
    },
  );
  if (lifecycle) registerLifecycleTools(server, lifecycle);
  registerTrajectoryTools(server, client);
  return server;
}

export const createTrajectoryMcpServer = createMcpServer;
