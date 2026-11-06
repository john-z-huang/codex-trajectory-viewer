import { z } from "zod";
import { ApiErrorSchema } from "../schemas.js";
import { McpClientError } from "../../shared/errors.js";
import { abortFailure, recoveryFor, statusCode } from "./api-errors.js";
import type { McpServerOptions } from "./client-options.js";
import { RequestLimiter } from "./request-limiter.js";

const GET_URL_LIMIT_BYTES = 8192;
const POST_BODY_LIMIT_BYTES = 512 * 1024;
const SAFE_CODE = /^[a-z][a-z0-9_]{1,63}$/;

interface AnalysisRequest {
  path: string;
  params: URLSearchParams;
  signal?: AbortSignal;
}

interface EncodedRequest {
  url: URL;
  method: "GET" | "POST";
  body?: string;
}

function sessionRefFor(path: string): string | undefined {
  if (path === "/api/mcp/sessions") return undefined;
  const match = /^\/api\/mcp\/sessions\/([A-Za-z0-9_-]+)$/.exec(path);
  if (match) return match[1];
  throw new McpClientError(
    "internal_error",
    "The MCP client constructed an unsupported analysis route.",
    "Retry after updating the MCP package.",
  );
}

function encodeRequest(baseUrl: URL, request: AnalysisRequest): EncodedRequest {
  const url = new URL(request.path, baseUrl);
  url.search = request.params.toString();
  const sessionRef = sessionRefFor(request.path);
  if (Buffer.byteLength(url.href, "utf8") <= GET_URL_LIMIT_BYTES)
    return { url, method: "GET" };
  const body = JSON.stringify({
    ...(sessionRef === undefined ? {} : { sessionRef }),
    params: Object.fromEntries(request.params.entries()),
  });
  if (Buffer.byteLength(body, "utf8") > POST_BODY_LIMIT_BYTES) {
    throw new McpClientError(
      "request_too_large",
      "The encoded read parameters exceed the 512 KiB local request limit.",
      "Split the read into smaller pages or shorten the filter/column value.",
    );
  }
  // POST 只承载同一只读查询，避免长过滤条件被 URL 长度截断。
  return { url: new URL("/api/mcp/query", baseUrl), method: "POST", body };
}

function fetchFailure(error: unknown): McpClientError {
  const message =
    error instanceof Error ? error.message : "HTTP request failed";
  const redirected =
    /redirect/i.test(message) ||
    (error instanceof Error && /redirect/i.test(String(error.cause)));
  if (redirected)
    return new McpClientError(
      "redirect_rejected",
      "The loopback server attempted an HTTP redirect, which the MCP client rejected.",
      "Use the server's direct http://127.0.0.1 endpoint.",
    );
  return new McpClientError(
    "server_unavailable",
    "The local trajectory HTTP server could not be reached.",
    "Start the trajectory server on loopback, then retry.",
  );
}

async function responseBody(
  response: Response,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (signal.aborted) throw abortFailure(signal, timeoutMs);
    // 非 JSON 错误响应仍按 HTTP 状态报告；流读取失败需与协议形状错误区分。
    if (error instanceof SyntaxError) return undefined;
    throw new McpClientError(
      "server_read_error",
      "The local server response ended before it could be read.",
      "Retry the request; if this repeats, restart the trajectory server.",
    );
  }
}

function httpFailure(response: Response, body: unknown): McpClientError {
  const parsed = ApiErrorSchema.safeParse(body);
  const code =
    parsed.success && SAFE_CODE.test(parsed.data.code)
      ? parsed.data.code
      : statusCode(response.status);
  return new McpClientError(
    code,
    parsed.success
      ? parsed.data.error
      : `The trajectory server returned HTTP ${response.status}.`,
    recoveryFor(code),
    parsed.success ? parsed.data.details : undefined,
  );
}

function parseResponse<T>(body: unknown, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new McpClientError(
    "invalid_server_response",
    "The trajectory server response did not match the expected API shape.",
    "Update the server and MCP packages together, then retry.",
    {
      issues: parsed.error.issues
        .slice(0, 8)
        .map(({ path, message }) => ({ path, message })),
    },
  );
}

export class AnalysisHttpTransport {
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;
  private readonly limiter: RequestLimiter;

  constructor(
    private readonly baseUrl: URL,
    private readonly options: McpServerOptions,
  ) {
    this.timeoutMs = options.timeoutMs ?? 30000;
    if (
      !Number.isInteger(this.timeoutMs) ||
      this.timeoutMs < 1000 ||
      this.timeoutMs > 300000
    ) {
      throw new McpClientError(
        "invalid_timeout",
        "The HTTP timeout must be between 1000 and 300000 milliseconds.",
        "Set CTV_MCP_TIMEOUT_MS within that range.",
      );
    }
    this.fetcher = options.fetcher ?? fetch;
    this.limiter = new RequestLimiter(
      options.maxConcurrent ?? 2,
      options.maxQueue ?? 16,
    );
  }

  async read<T>(request: AnalysisRequest, schema: z.ZodType<T>): Promise<T> {
    const encoded = encodeRequest(this.baseUrl, request);
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeout])
      : timeout;
    // 排队、懒启动和 HTTP 读取共用同一截止时间；所有退出路径都释放并发名额。
    const release = await this.limiter.acquire(signal, this.timeoutMs);
    try {
      await this.options.beforeRequest?.(signal);
      if (signal.aborted) throw abortFailure(signal, this.timeoutMs);
      const response = await this.fetch(encoded, signal);
      const body = await responseBody(response, signal, this.timeoutMs);
      if (!response.ok) throw httpFailure(response, body);
      return parseResponse(body, schema);
    } finally {
      release();
    }
  }

  private async fetch(
    request: EncodedRequest,
    signal: AbortSignal,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetcher(request.url, {
        method: request.method,
        redirect: "error",
        signal,
        headers:
          request.method === "POST"
            ? { accept: "application/json", "content-type": "application/json" }
            : { accept: "application/json" },
        ...(request.body === undefined ? {} : { body: request.body }),
      });
    } catch (error) {
      if (signal.aborted) throw abortFailure(signal, this.timeoutMs);
      throw fetchFailure(error);
    }
    if (response.url && new URL(response.url).origin !== this.baseUrl.origin) {
      throw new McpClientError(
        "redirect_rejected",
        "The response came from a different origin; the MCP client rejected it.",
        "Use the server's direct http://127.0.0.1 endpoint.",
      );
    }
    return response;
  }
}
