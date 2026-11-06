import path from "node:path";
import { pathToFileURL } from "node:url";
import { LocalFailure } from "./config/index.js";
import { main } from "./runtime/index.js";
export { main };
export { executeRestricted } from "./runtime/index.js";

export function reportPreflightFailure(error) {
  process.stdout.write(
    JSON.stringify({
      status: "FAIL",
      code: error instanceof LocalFailure ? error.code : "preflight_failed",
    }) + "\n",
  );
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
)
  main().catch(reportPreflightFailure);
