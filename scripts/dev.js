import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDevelopment } from "./dev/session.js";

export { startDevelopment } from "./dev/session.js";

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (
    args.some((argument) => !["--server-only", "--logs"].includes(argument)) ||
    new Set(args).size !== args.length
  ) {
    console.error("Usage: node scripts/dev.js [--server-only] [--logs]");
    process.exitCode = 1;
  } else {
    const development = startDevelopment({
      serverOnly: args.includes("--server-only"),
      logs: args.includes("--logs"),
    });
    void development.done.then((code) => {
      process.exitCode = code;
    });
  }
}
