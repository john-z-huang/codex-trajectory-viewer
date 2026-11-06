import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TrajectoryApiClient } from "./api-client.js";
import { registerSessionTools } from "./session-tools.js";
import { registerRolloutTools } from "./rollout-tools.js";
import { registerSqliteTools } from "./sqlite-tools.js";

export { TrajectoryApiClient, validateSqliteTable } from "./api-client.js";
export {
  makeServerOptionsFromEnv,
  type McpServerOptions,
} from "./http/client-options.js";
export { SERVER_INSTRUCTIONS } from "./instructions.js";
// 跨包 HTTP/DTO 契约验收通过公共入口校验响应，避免依赖模块内部路径。
export {
  SessionListSchema,
  OverviewSchema,
  RolloutPageSchema,
  RolloutRawSchema,
  RolloutSearchSchema,
  SqlitePageSchema,
  SqliteValueSchema,
  HistorySearchSchema,
} from "./schemas.js";
export { jsonlFilterTypes, sqliteFilterTypes } from "./type-filters.js";

export function registerTrajectoryTools(
  server: McpServer,
  client: TrajectoryApiClient,
): void {
  registerSessionTools(server, client);
  registerRolloutTools(server, client);
  registerSqliteTools(server, client);
}
