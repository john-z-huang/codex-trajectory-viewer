/**
 * 将有界 JSON POST 查询校验并转交固定只读分析路由。
 */
import { TextDecoder } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleAnalysisApi, type AnalysisApiOptions } from "./api.js";
import { AnalysisError } from "./protocol.js";
import { isJsonRecord } from "../types.js";

const MAX_QUERY_BYTES = 512 * 1024;
const QUERY_PARAMETERS = new Set([
  "view",
  "maxBytes",
  "sessionId",
  "q",
  "cwd",
  "archived",
  "limit",
  "cursor",
  "revision",
  "line",
  "offset",
  "table",
  "rowRef",
  "column",
  "afterLine",
  "afterIndex",
  "includeTypes",
  "excludeTypes",
]);

/**
 * 发送受限查询错误，保持稳定状态与分类。
 */
function sendError(response: ServerResponse, error: AnalysisError): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(error.status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify({ error: error.message, code: error.code }));
}

/**
 * 在读取正文前拒绝声明长度超出上限的请求。
 */
function validateBodyLength(request: IncomingMessage): void {
  const length = request.headers["content-length"];
  if (
    length !== undefined &&
    (!/^\d+$/.test(length) || Number(length) > MAX_QUERY_BYTES)
  ) {
    request.resume();
    throw new AnalysisError(
      413,
      "query_too_large",
      "查询正文超过 512 KiB 上限。",
    );
  }
}
/**
 * 有界收集请求正文，并在超限或断连时释放监听。
 */
function readBody(request: IncomingMessage): Promise<Buffer> {
  try {
    validateBodyLength(request);
  } catch (error) {
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    /**
     * 移除本次异步步骤的监听与临时资源。
     */
    const cleanup = () => {
      request.off("data", onData);
      request.off("end", onEnd);
      request.off("aborted", onAborted);
      request.off("error", onError);
    };
    /**
     * 接收当前数据块并执行本次读取的累计限制。
     */
    const onData = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_QUERY_BYTES) {
        cleanup();
        request.resume();
        reject(
          new AnalysisError(
            413,
            "query_too_large",
            "查询正文超过 512 KiB 上限。",
          ),
        );
      } else chunks.push(chunk);
    };
    /**
     * 在流结束时完成当前读取。
     */
    const onEnd = () => {
      cleanup();
      resolve(Buffer.concat(chunks, bytes));
    };
    /**
     * 在请求中断时终止当前读取。
     */
    const onAborted = () => {
      cleanup();
      const error = new Error("Operation aborted");
      error.name = "AbortError";
      reject(error);
    };
    /**
     * 将当前流错误交给统一失败路径。
     */
    const onError = () => {
      cleanup();
      reject(new AnalysisError(400, "invalid_input", "无法读取查询正文。"));
    };
    request.on("data", onData);
    request.once("end", onEnd);
    request.once("aborted", onAborted);
    request.once("error", onError);
    if (request.aborted || request.destroyed) onAborted();
  });
}

/**
 * 只接受未压缩的 JSON 请求体。 Read-only transport for parameters whose encoded GET URL would exceed HTTP limits. */
function validateMedia(options: AnalysisApiOptions): void {
  if (options.url.search || options.url.hash)
    throw new AnalysisError(400, "invalid_input", "查询入口不接受 URL 参数。");
  const { request } = options;
  const media = (request.headers["content-type"] ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  const encoding = request.headers["content-encoding"];
  if (media === "application/json" && (!encoding || encoding === "identity"))
    return;
  request.resume();
  throw new AnalysisError(
    415,
    "unsupported_media_type",
    "查询正文必须是未压缩的 application/json。",
  );
}
/**
 * 在正文预算内解析 JSON 并保留可读输入错误。
 */
async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(await readBody(request)),
    );
  } catch (error) {
    if (
      error instanceof AnalysisError ||
      (error instanceof Error && error.name === "AbortError")
    )
      throw error;
    throw new AnalysisError(
      400,
      "invalid_input",
      "查询正文必须是有效的 UTF-8 JSON。",
    );
  }
}
/**
 * 校验只读查询信封，不接受未知结构字段。
 */
function queryEnvelope(body: unknown) {
  if (
    !isJsonRecord(body) ||
    Object.keys(body).some((key) => !["sessionRef", "params"].includes(key)) ||
    !isJsonRecord(body.params)
  )
    throw new AnalysisError(
      400,
      "invalid_input",
      "查询结构必须为 {sessionRef?, params: object}。",
    );
  return { sessionRef: body.sessionRef, params: body.params };
}
/**
 * 校验已发现会话的不透明引用形状。
 */
function sessionReference(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "string" ||
    value.length > 16384 ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    throw new AnalysisError(
      400,
      "invalid_input",
      "sessionRef 必须是有效的不透明会话引用。",
    );
  return value;
}
/**
 * 仅接受白名单中的字符串参数。
 */
function queryParameters(
  params: Record<string, unknown>,
): Array<[string, string]> {
  const entries = Object.entries(params);
  const parameters: Array<[string, string]> = [];
  if (entries.length > 16)
    throw new AnalysisError(
      400,
      "invalid_input",
      "查询仅接受最多 16 个已知字符串参数。",
    );
  for (const [key, value] of entries) {
    if (!QUERY_PARAMETERS.has(key) || typeof value !== "string")
      throw new AnalysisError(
        400,
        "invalid_input",
        "查询仅接受最多 16 个已知字符串参数。",
      );
    parameters.push([key, value]);
  }
  return parameters;
}
/**
 * 将合法查询转换到固定分析路由。
 */
function queryTarget(body: unknown): URL {
  const envelope = queryEnvelope(body);
  const sessionRef = sessionReference(envelope.sessionRef);
  const parameters = queryParameters(envelope.params);
  const target = new URL(
    `/api/mcp/sessions${sessionRef === undefined ? "" : "/" + sessionRef}`,
    "http://127.0.0.1",
  );
  for (const [key, value] of parameters) target.searchParams.set(key, value);
  return target;
}
/**
 * 接收有界 POST 信封并复用只读分析处理器。
 */
export async function handleAnalysisQuery(
  options: AnalysisApiOptions,
): Promise<void> {
  try {
    validateMedia(options);
    const target = queryTarget(await readJsonBody(options.request));
    await handleAnalysisApi({ ...options, url: target });
  } catch (error) {
    if (error instanceof AnalysisError) sendError(options.response, error);
    else if (!(error instanceof Error && error.name === "AbortError"))
      sendError(
        options.response,
        new AnalysisError(400, "invalid_input", "无法读取查询正文。"),
      );
  }
}
