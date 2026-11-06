import { spawn, type ChildProcess } from "node:child_process";
import { McpClientError } from "../shared/errors.js";
import { lifecycleFailure as failure } from "./errors.js";

export function hasExited(child: ChildProcess): boolean {
  return (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  );
}

function waitExit(child: ChildProcess, milliseconds: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit);
      resolve(false);
    }, milliseconds);
    child.once("exit", onExit);
  });
}

interface SpawnOptions {
  entry: string;
  environment: NodeJS.ProcessEnv;
  instanceId: string;
  port: string;
}

export function spawnServer(options: SpawnOptions): ChildProcess {
  const environment: NodeJS.ProcessEnv = {
    ...options.environment,
    PORT: options.port,
    CTV_MCP_INSTANCE_ID: options.instanceId,
  };
  for (const key of [
    "NODE_OPTIONS",
    "NODE_PATH",
    "NODE_V8_COVERAGE",
    "NODE_COMPILE_CACHE",
    "NODE_REDIRECT_WARNINGS",
  ])
    delete environment[key];
  const child = spawn(process.execPath, [options.entry], {
    env: environment,
    shell: false,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  // ready 等待器会临时订阅 error；保留兜底监听以覆盖等待器拆除后的退出窗口。
  child.on("error", () => undefined);
  return child;
}

function isReadyMessage(message: unknown, instanceId: string): boolean {
  return (
    !!message &&
    typeof message === "object" &&
    "type" in message &&
    message.type === "ready" &&
    "instanceId" in message &&
    message.instanceId === instanceId
  );
}

export function waitReady(
  child: ChildProcess,
  options: { instanceId: string; timeoutMs: number },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: McpClientError) => {
      clearTimeout(timer);
      child.removeListener("message", onMessage);
      child.removeListener("exit", onExit);
      child.removeListener("error", onError);
      if (error) reject(error);
      else resolve();
    };
    const onMessage = (message: unknown) => {
      if (isReadyMessage(message, options.instanceId)) finish();
    };
    const onExit = () =>
      finish(
        failure(
          "server_start_failed",
          "The trajectory server exited before it became ready; check the build and port availability.",
        ),
      );
    const onError = () =>
      finish(
        failure(
          "server_start_failed",
          "The compiled trajectory server could not be started.",
        ),
      );
    const timer = setTimeout(
      () =>
        finish(
          failure(
            "server_start_timeout",
            "The trajectory server did not become ready within the startup deadline.",
          ),
        ),
      options.timeoutMs,
    );
    child.on("message", onMessage);
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

export async function stopOwnedChild(
  child: ChildProcess,
  timeoutMs: number,
): Promise<void> {
  if (!hasExited(child)) {
    child.kill("SIGTERM");
    if (!(await waitExit(child, timeoutMs))) {
      child.kill("SIGKILL");
      if (!(await waitExit(child, timeoutMs)))
        throw failure(
          "server_stop_timeout",
          "The owned server did not exit after forced shutdown.",
        );
    }
  }
  if (child.connected) child.disconnect();
}
