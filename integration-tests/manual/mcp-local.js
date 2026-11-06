// Compatibility entry: all real-data work is performed by the explicit MCP suite.
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  main,
  reportPreflightFailure,
} from "../../trajectory-mcp/test/live/runner.js";
export {
  classifyMcpFailure,
  parseLocalArgs,
  safeCallContext,
  validatePermissionArguments,
  validateTargetConfig,
} from "../../trajectory-mcp/test/live/config/index.js";
if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
)
  main().catch(reportPreflightFailure);
