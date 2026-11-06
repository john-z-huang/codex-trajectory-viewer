import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validateBaseUrl } from "../shared/loopback-url.js";
import { McpClientError } from "../shared/errors.js";
import { lifecycleFailure as failure } from "./errors.js";
import { probe, type Health } from "./health.js";
import { hasExited, spawnServer, waitReady, stopOwnedChild } from "./child.js";

export interface LifecycleStatus {
  source: "server_lifecycle";
  state: "running" | "stopped";
  ownership: "owned" | "external" | "none";
  managed: true;
  baseUrl: string;
}

interface LifecycleOptions {
  baseUrl: string;
  environment?: NodeJS.ProcessEnv;
  /** 仅供合成测试编程覆盖，工具参数和环境变量均不能指定入口。 */
  serverEntry?: string;
  startupTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

export function managedMode(env: NodeJS.ProcessEnv = process.env): boolean {
  if (
    env.CTV_MCP_MANAGE_SERVER !== undefined &&
    !["0", "1"].includes(env.CTV_MCP_MANAGE_SERVER)
  ) {
    throw failure(
      "invalid_lifecycle_mode",
      "CTV_MCP_MANAGE_SERVER must be 0 or 1.",
    );
  }
  return (
    env.CTV_MCP_MANAGE_SERVER === "1" ||
    (env.CTV_MCP_MANAGE_SERVER !== "0" && env.CTV_MCP_SERVER_URL === undefined)
  );
}

export class ServerLifecycle {
  readonly baseUrl: URL;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly serverEntry: string;
  private readonly startupTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private child?: ChildProcess;
  private instanceId?: string;
  private queue: Promise<unknown> = Promise.resolve();
  private closing = false;

  constructor(options: LifecycleOptions) {
    this.baseUrl = validateBaseUrl(options.baseUrl);
    this.environment = options.environment ?? process.env;
    this.serverEntry =
      options.serverEntry ??
      fileURLToPath(
        new URL(
          "../../../trajectory-server/server-dist/mcp-host.js",
          import.meta.url,
        ),
      );
    this.startupTimeoutMs = options.startupTimeoutMs ?? 5000;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? 2000;
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private ownership(health: Health | null): LifecycleStatus["ownership"] {
    if (!health) return "none";
    const owned =
      this.child &&
      !hasExited(this.child) &&
      health.instanceId === this.instanceId;
    return owned ? "owned" : "external";
  }

  private statusValue(health: Health | null): LifecycleStatus {
    return {
      source: "server_lifecycle",
      state: health ? "running" : "stopped",
      ownership: this.ownership(health),
      managed: true,
      baseUrl: this.baseUrl.origin,
    };
  }

  start(): Promise<LifecycleStatus> {
    return this.serialized(() => this.startAvailable());
  }

  private async requireBuild(): Promise<void> {
    try {
      await access(this.serverEntry);
    } catch {
      throw failure(
        "server_build_missing",
        "The compiled trajectory server is missing. Build trajectory-server before starting it through MCP.",
      );
    }
  }

  private async startAvailable(): Promise<LifecycleStatus> {
    if (this.closing)
      throw failure(
        "server_lifecycle_closed",
        "The MCP server is shutting down.",
      );
    const existing = await probe(this.baseUrl);
    if (existing) return this.statusValue(existing);
    // 子进程仍存活但监听不健康时，先回收，再创建替代进程。
    await this.stopChild();
    await this.requireBuild();
    const instanceId = randomBytes(24).toString("hex");
    const child = spawnServer({
      entry: this.serverEntry,
      environment: this.environment,
      instanceId,
      port: this.baseUrl.port || "80",
    });
    this.child = child;
    this.instanceId = instanceId;
    return this.awaitOwnedServer(child, instanceId);
  }

  private async awaitOwnedServer(
    child: ChildProcess,
    instanceId: string,
  ): Promise<LifecycleStatus> {
    try {
      await waitReady(child, { instanceId, timeoutMs: this.startupTimeoutMs });
      const health = await probe(this.baseUrl);
      if (!health || health.instanceId !== instanceId)
        throw failure(
          "server_identity_mismatch",
          "The started child could not prove ownership of the loopback listener.",
        );
      return this.statusValue(health);
    } catch (error) {
      await this.stopChild();
      const external = await this.reuseAfterBindRace(error);
      if (external) return this.statusValue(external);
      throw error;
    }
  }

  private async reuseAfterBindRace(error: unknown): Promise<Health | null> {
    if (
      this.closing ||
      !(error instanceof McpClientError) ||
      error.code !== "server_start_failed"
    )
      return null;
    // 多个 MCP 同时发现空闲端口时，仅复用随后验证身份成功的获胜者；HTTP 故障继续向外抛出。
    for (let attempt = 0; attempt < 3; attempt++) {
      const external = await probe(this.baseUrl);
      if (external) return external;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }

  private async stopChild(): Promise<void> {
    if (!this.child) return;
    await stopOwnedChild(this.child, this.shutdownTimeoutMs);
    this.child = undefined;
    this.instanceId = undefined;
  }

  status(): Promise<LifecycleStatus> {
    return this.serialized(async () =>
      this.statusValue(await probe(this.baseUrl)),
    );
  }

  async ensure(signal: AbortSignal): Promise<void> {
    if (signal.aborted)
      throw failure(
        "cancelled",
        "The request was cancelled before starting its local server.",
      );
    const running = this.start();
    await new Promise<void>((resolve, reject) => {
      const onAbort = () =>
        reject(
          failure(
            "cancelled",
            "The request was cancelled while waiting for its local server.",
          ),
        );
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
      running
        .then(() => resolve(), reject)
        .finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  stop(): Promise<LifecycleStatus> {
    return this.serialized(async () => {
      await this.stopChild();
      return this.statusValue(await probe(this.baseUrl));
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.serialized(() => this.stopChild());
  }
}
