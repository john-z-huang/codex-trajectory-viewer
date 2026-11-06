import path from "node:path";
import { pathToFileURL } from "node:url";
import { installCodexMcp, InstallFailure } from "./mcp-install/index.js";

export {
  parseInstallArgs,
  installationPlan,
  installCodexMcp,
} from "./mcp-install/index.js";

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  installCodexMcp(process.argv.slice(2)).catch((error) => {
    const failure =
      error instanceof InstallFailure
        ? error
        : new InstallFailure(
            "installation_failed",
            "安装未完成；外部命令或文件不可用，未打印原始配置和错误。",
          );
    process.stderr.write(`${failure.code}: ${failure.message}\n`);
    process.exitCode = 1;
  });
}
