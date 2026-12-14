import { request, type ClientRequest, type IncomingMessage } from "node:http";
import { McpClientError } from "../shared/errors.js";
import { lifecycleFailure as failure } from "./errors.js";

export interface Health {
  instanceId?: string;
}

type ProbeResult = Health | null | McpClientError;
interface ProbeCompletion {
  resolve: (value: Health | null) => void;
  reject: (error: McpClientError) => void;
}

interface ServerIdentity {
  service: "codex-trajectory-server";
  protocol: 1;
  instanceId?: unknown;
}

function isServerIdentity(value: unknown): value is ServerIdentity {
  return (
    value !== null &&
    typeof value === "object" &&
    "service" in value &&
    value.service === "codex-trajectory-server" &&
    "protocol" in value &&
    value.protocol === 1
  );
}

function parseIdentity(
  response: IncomingMessage,
  chunks: Buffer[],
): Health | McpClientError {
  if (response.statusCode !== 200)
    return failure(
      "server_identity_mismatch",
      "The loopback port is occupied by an incompatible or unhealthy HTTP service.",
    );
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!isServerIdentity(value)) throw new Error();
    const instanceId =
      "instanceId" in value && typeof value.instanceId === "string"
        ? value.instanceId
        : undefined;
    return { instanceId };
  } catch {
    return failure(
      "server_identity_mismatch",
      "The loopback port did not provide a compatible server identity.",
    );
  }
}

class IdentityProbe {
  private request?: ClientRequest;
  private response?: IncomingMessage;
  private deadline?: NodeJS.Timeout;
  private settled = false;
  private readonly chunks: Buffer[] = [];
  private size = 0;

  constructor(private readonly completion: ProbeCompletion) {}

  start(baseUrl: URL): void {
    this.request = request(
      new URL("/api/mcp/health", baseUrl),
      { method: "GET", agent: false },
      (response) => this.read(response),
    );
    this.deadline = setTimeout(
      () =>
        this.finish(
          failure(
            "server_health_timeout",
            "The occupied loopback port did not answer its identity probe in time.",
          ),
        ),
      1000,
    );
    this.request.on("error", (error: NodeJS.ErrnoException) =>
      this.onRequestError(error),
    );
    this.request.end();
  }

  private read(response: IncomingMessage): void {
    this.response = response;
    response.on("data", (chunk: Buffer) => this.append(chunk));
    response.on("error", () =>
      this.finish(
        failure(
          "server_health_failed",
          "The server identity response could not be read.",
        ),
      ),
    );
    response.on("end", () => this.finish(parseIdentity(response, this.chunks)));
  }

  private append(chunk: Buffer): void {
    this.size += chunk.length;
    if (this.size <= 2048) {
      this.chunks.push(chunk);
      return;
    }
    this.response?.destroy();
    this.finish(
      failure(
        "server_identity_mismatch",
        "The loopback port did not provide a compatible server identity.",
      ),
    );
  }

  private onRequestError(error: NodeJS.ErrnoException): void {
    if (error.code === "ECONNREFUSED") {
      this.finish(null);
      return;
    }
    this.finish(
      error instanceof McpClientError
        ? error
        : failure(
            "server_health_failed",
            "The loopback server identity could not be checked.",
          ),
    );
  }

  private disposeResponse(): void {
    if (!this.response) return;
    this.response.removeAllListeners("data");
    this.response.removeAllListeners("end");
    this.response.removeAllListeners("error");
    // destroy 后仍可能发出 error；完成后的探针必须吸收该清理阶段事件。
    this.response.on("error", () => undefined);
    this.response.destroy();
  }

  private finish(result: ProbeResult): void {
    if (this.settled) return;
    this.settled = true;
    clearTimeout(this.deadline);
    this.disposeResponse();
    this.request?.removeAllListeners("error");
    this.request?.on("error", () => undefined);
    this.request?.destroy();
    if (result instanceof McpClientError) this.completion.reject(result);
    else this.completion.resolve(result);
  }
}

/** 只有 ECONNREFUSED 表示端口空闲，其余探针失败都不能授权尝试绑定。 */
export function probe(baseUrl: URL): Promise<Health | null> {
  return new Promise((resolve, reject) => {
    new IdentityProbe({ resolve, reject }).start(baseUrl);
  });
}
