import { TextDecoder } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleAnalysisApi, type AnalysisApiOptions } from "./analysis-api.js";
import { AnalysisError } from "./analysis-utils.js";
import { isJsonRecord } from "./types.js";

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

function sendError(response: ServerResponse, error: AnalysisError): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(error.status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify({ error: error.message, code: error.code }));
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  const length = request.headers["content-length"];
  if (
    length !== undefined &&
    (!/^\d+$/.test(length) || Number(length) > MAX_QUERY_BYTES)
  ) {
    request.resume();
    return Promise.reject(
      new AnalysisError(413, "query_too_large", "查询正文超过 512 KiB 上限。"),
    );
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    const cleanup = () => {
      request.off("data", onData);
      request.off("end", onEnd);
      request.off("aborted", onAborted);
      request.off("error", onError);
    };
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
    const onEnd = () => {
      cleanup();
      resolve(Buffer.concat(chunks, bytes));
    };
    const onAborted = () => {
      cleanup();
      const error = new Error("Operation aborted");
      error.name = "AbortError";
      reject(error);
    };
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

/** Read-only transport for parameters whose encoded GET URL would exceed HTTP limits. */
export async function handleAnalysisQuery(
  options: AnalysisApiOptions,
): Promise<void> {
  const { request, response, url } = options;
  try {
    if (url.search || url.hash)
      throw new AnalysisError(
        400,
        "invalid_input",
        "查询入口不接受 URL 参数。",
      );
    if (
      (request.headers["content-type"] ?? "")
        .split(";", 1)[0]
        .trim()
        .toLowerCase() !== "application/json" ||
      (request.headers["content-encoding"] &&
        request.headers["content-encoding"] !== "identity")
    ) {
      request.resume();
      throw new AnalysisError(
        415,
        "unsupported_media_type",
        "查询正文必须是未压缩的 application/json。",
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await readBody(request),
        ),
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
    if (
      !isJsonRecord(body) ||
      Object.keys(body).some(
        (key) => !["sessionRef", "params"].includes(key),
      ) ||
      !isJsonRecord(body.params)
    ) {
      throw new AnalysisError(
        400,
        "invalid_input",
        "查询结构必须为 {sessionRef?, params: object}。",
      );
    }
    const sessionRef = body.sessionRef;
    if (
      sessionRef !== undefined &&
      (typeof sessionRef !== "string" ||
        sessionRef.length > 16_384 ||
        !/^[A-Za-z0-9_-]+$/.test(sessionRef))
    ) {
      throw new AnalysisError(
        400,
        "invalid_input",
        "sessionRef 必须是有效的不透明会话引用。",
      );
    }
    const parameters = Object.entries(body.params);
    if (
      parameters.length > 16 ||
      parameters.some(
        ([key, value]) =>
          !QUERY_PARAMETERS.has(key) || typeof value !== "string",
      )
    ) {
      throw new AnalysisError(
        400,
        "invalid_input",
        "查询仅接受最多 16 个已知字符串参数。",
      );
    }
    const target = new URL(
      `/api/mcp/sessions${typeof sessionRef === "string" ? "/" + sessionRef : ""}`,
      "http://127.0.0.1",
    );
    for (const [key, value] of parameters)
      target.searchParams.set(key, value as string);
    await handleAnalysisApi({ ...options, url: target });
  } catch (error) {
    if (error instanceof AnalysisError) sendError(response, error);
    else if (!(error instanceof Error && error.name === "AbortError"))
      sendError(
        response,
        new AnalysisError(400, "invalid_input", "无法读取查询正文。"),
      );
  }
}
