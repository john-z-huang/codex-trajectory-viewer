/**
 * 启动仅提供 MCP 数据路由的无日志回环宿主。
 */
import { createAppServer } from "./index.js";

// This fixed entry is launched only by the MCP lifecycle manager. It deliberately
// supplies no logger and exposes only analysis routes, without a Web or log host.
const port = Number(process.env.PORT);
const instanceId = process.env.CTV_MCP_INSTANCE_ID;
if (
  !process.send ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  !instanceId ||
  !/^[a-f0-9]{48}$/.test(instanceId)
) {
  process.exitCode = 1;
  if (process.connected) process.disconnect();
} else {
  const server = createAppServer({ mcpOnly: true, mcpInstanceId: instanceId });
  let stopping = false;
  let shutdownTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * 关闭本进程启动的专用宿主并释放退出资源。
   */
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => {
      if (shutdownTimer) clearTimeout(shutdownTimer);
      if (process.connected) process.disconnect();
    });
    server.closeIdleConnections();
    shutdownTimer = setTimeout(() => server.closeAllConnections(), 1000);
    shutdownTimer.unref();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("disconnect", stop);
  server.once("error", () => {
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  });
  server.listen(port, "127.0.0.1", () => {
    if (stopping || !process.connected) {
      server.close();
      server.closeAllConnections();
      if (process.connected) process.disconnect();
      return;
    }
    process.send?.({ type: "ready", instanceId }, () => undefined);
  });
}
