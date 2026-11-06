import { fileURLToPath } from "node:url";
import { runIsolationVerification } from "./isolation/index.js";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

runIsolationVerification(projectRoot).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
