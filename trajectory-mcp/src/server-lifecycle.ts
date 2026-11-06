import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import { request, type IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import { McpClientError, validateBaseUrl } from "./api-client.js";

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
  /** Programmatic synthetic-test override; never accepted from a tool or environment. */
  serverEntry?: string;
  startupTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

interface Health {
  instanceId?: string;
}

function failure(code: string, message: string): McpClientError {
  return new McpClientError(
    code,
    message,
    "Check the local server build and lifecycle status, then retry.",
  );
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

/** A bounded identity probe. Only ECONNREFUSED means it is safe to attempt a bind. */
function probe(baseUrl: URL): Promise<Health | null> {
  return new Promise((resolve, reject) => {
    let responseStream: IncomingMessage | undefined;
    let settled = false;
    const finish = (value: Health | null | McpClientError) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (responseStream) {
        responseStream.removeAllListeners("data");
        responseStream.removeAllListeners("end");
        responseStream.removeAllListeners("error");
        responseStream.on("error", () => undefined);
        responseStream.destroy();
      }
      req.removeAllListeners("error");
      req.on("error", () => undefined);
      req.destroy();
      if (value instanceof McpClientError) reject(value);
      else resolve(value);
    };
    const req = request(
      new URL("/api/mcp/health", baseUrl),
      { method: "GET", agent: false },
      (response) => {
        responseStream = response;
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 2048) {
            response.destroy();
            finish(
              failure(
                "server_identity_mismatch",
                "The loopback port did not provide a compatible server identity.",
              ),
            );
          } else chunks.push(chunk);
        });
        response.on("error", () =>
          finish(
            failure(
              "server_health_failed",
              "The server identity response could not be read.",
            ),
          ),
        );
        response.on("end", () => {
          if (response.statusCode !== 200) {
            finish(
              failure(
                "server_identity_mismatch",
                "The loopback port is occupied by an incompatible or unhealthy HTTP service.",
              ),
            );
            return;
          }
          try {
            const value: unknown = JSON.parse(
              Buffer.concat(chunks).toString("utf8"),
            );
            if (
              !value ||
              typeof value !== "object" ||
              !("service" in value) ||
              value.service !== "codex-trajectory-server" ||
              !("protocol" in value) ||
              value.protocol !== 1
            )
              throw new Error();
            const instanceId =
              "instanceId" in value && typeof value.instanceId === "string"
                ? value.instanceId
                : undefined;
            finish({ instanceId });
          } catch {
            finish(
              failure(
                "server_identity_mismatch",
                "The loopback port did not provide a compatible server identity.",
              ),
            );
          }
        });
      },
    );
    const deadline = setTimeout(
      () =>
        finish(
          failure(
            "server_health_timeout",
            "The occupied loopback port did not answer its identity probe in time.",
          ),
        ),
      1000,
    );
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ECONNREFUSED") finish(null);
      else
        finish(
          error instanceof McpClientError
            ? error
            : failure(
                "server_health_failed",
                "The loopback server identity could not be checked.",
              ),
        );
    });
    req.end();
  });
}

function hasExited(child: ChildProcess): boolean {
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

export class ServerLifecycle {
  readonly baseUrl: URL;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly serverEntry: string;
  private readonly startupTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private child: ChildProcess | undefined;
  private instanceId: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private closing = false;

  constructor(options: LifecycleOptions) {
    this.baseUrl = validateBaseUrl(options.baseUrl);
    this.environment = options.environment ?? process.env;
    this.serverEntry =
      options.serverEntry ??
      fileURLToPath(
        new URL(
          "../../trajectory-server/server-dist/mcp-host.js",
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

  private statusValue(health: Health | null): LifecycleStatus {
    return {
      source: "server_lifecycle",
      state: health ? "running" : "stopped",
      ownership: health
        ? this.child &&
          !hasExited(this.child) &&
          health.instanceId === this.instanceId
          ? "owned"
          : "external"
        : "none",
      managed: true,
      baseUrl: this.baseUrl.origin,
    };
  }

  status(): Promise<LifecycleStatus> {
    return this.serialized(async () =>
      this.statusValue(await probe(this.baseUrl)),
    );
  }

  start(): Promise<LifecycleStatus> {
    return this.serialized(async () => {
      if (this.closing)
        throw failure(
          "server_lifecycle_closed",
          "The MCP server is shutting down.",
        );
      const existing = await probe(this.baseUrl);
      if (existing) return this.statusValue(existing);
      // A child that is alive without a healthy listener must be reaped before replacement.
      await this.stopChild();
      await access(this.serverEntry).catch(() => {
        throw failure(
          "server_build_missing",
          "The compiled trajectory server is missing. Build trajectory-server before starting it through MCP.",
        );
      });
      const instanceId = randomBytes(24).toString("hex");
      const environment: NodeJS.ProcessEnv = {
        ...this.environment,
        PORT: this.baseUrl.port || "80",
        CTV_MCP_INSTANCE_ID: instanceId,
      };
      for (const key of [
        "NODE_OPTIONS",
        "NODE_PATH",
        "NODE_V8_COVERAGE",
        "NODE_COMPILE_CACHE",
        "NODE_REDIRECT_WARNINGS",
      ])
        delete environment[key];
      const child = spawn(process.execPath, [this.serverEntry], {
        env: environment,
        shell: false,
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      this.child = child;
      this.instanceId = instanceId;
      child.on("error", () => undefined);
      try {
        await new Promise<void>((resolve, reject) => {
          const finish = (error?: McpClientError) => {
            clearTimeout(timer);
            child.removeListener("message", onMessage);
            child.removeListener("exit", onExit);
            child.removeListener("error", onError);
            if (error) reject(error);
            else resolve();
          };
          const onMessage = (message: unknown) => {
            if (
              message &&
              typeof message === "object" &&
              "type" in message &&
              message.type === "ready" &&
              "instanceId" in message &&
              message.instanceId === instanceId
            )
              finish();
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
            this.startupTimeoutMs,
          );
          child.on("message", onMessage);
          child.once("exit", onExit);
          child.once("error", onError);
        });
        const health = await probe(this.baseUrl);
        if (!health || health.instanceId !== instanceId)
          throw failure(
            "server_identity_mismatch",
            "The started child could not prove ownership of the loopback listener.",
          );
        return this.statusValue(health);
      } catch (error) {
        await this.stopChild();
        // Another MCP process may have won the bind after both probed an empty
        // port. Reuse only a subsequently verified identity, never an HTTP fault.
        if (
          !this.closing &&
          error instanceof McpClientError &&
          error.code === "server_start_failed"
        ) {
          for (let attempt = 0; attempt < 3; attempt++) {
            const external = await probe(this.baseUrl);
            if (external) return this.statusValue(external);
            if (attempt < 2)
              await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        throw error;
      }
    });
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

  private async stopChild(): Promise<void> {
    const child = this.child;
    if (!child) return;
    if (!hasExited(child)) {
      child.kill("SIGTERM");
      if (!(await waitExit(child, this.shutdownTimeoutMs))) {
        child.kill("SIGKILL");
        if (!(await waitExit(child, this.shutdownTimeoutMs)))
          throw failure(
            "server_stop_timeout",
            "The owned server did not exit after forced shutdown.",
          );
      }
    }
    if (child.connected) child.disconnect();
    this.child = undefined;
    this.instanceId = undefined;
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
