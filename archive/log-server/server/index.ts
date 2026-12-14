import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLogHandler } from "./http/handler.js";
interface Options {
  logRoot?: string;
}
export function createLogServer(options: Options = {}) {
  const root =
    options.logRoot ??
    process.env.CTV_LOG_ROOT ??
    path.join(
      os.homedir(),
      ".local",
      "state",
      "codex-trajectory-viewer",
      "logs",
    );
  return createServer(createLogHandler(root));
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const port = Number(process.env.CTV_LOG_VIEWER_PORT ?? 4318);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("CTV_LOG_VIEWER_PORT 必须为 0–65535 的整数");
  const server = createLogServer();
  server.once("error", (error) => {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      console.error(
        `日志服务启动失败：127.0.0.1:${port} 已被占用（EADDRINUSE）。请停止原服务后重试。`,
      );
    } else {
      console.error(
        `日志服务启动失败：无法监听 127.0.0.1:${port}，请检查端口和权限。`,
      );
    }
    process.exitCode = 1;
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
  server.listen(port, "127.0.0.1", () => {
    const address = server.address();
    console.log(
      "Codex log server listening on http://127.0.0.1:" +
        (typeof address === "object" && address ? address.port : port),
    );
  });
}
