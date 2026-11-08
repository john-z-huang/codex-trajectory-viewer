import type { ServerResponse } from "node:http";
import { classifySafeError } from "../logger.js";
import type { RolloutContext } from "./context.js";
import { sendReadError } from "./http.js";
function abortError(): Error {
  const error = new Error("Operation aborted");
  error.name = "AbortError";
  return error;
}

/**
 * 等待响应可写后继续输出，避免堆积整行原文。
 */
async function writeChunkWithBackpressure(
  response: ServerResponse,
  chunk: Buffer,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || response.destroyed) throw abortError();
  if (response.write(chunk)) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      response.off("drain", onDrain);
      response.off("error", onError);
      response.off("close", onClose);
      signal.removeEventListener("abort", onAbort);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(abortError());
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    response.once("drain", onDrain);
    response.once("error", onError);
    response.once("close", onClose);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted || response.destroyed) onAbort();
    else if (!response.writableNeedDrain) onDrain();
  });
}

/**
 * 首块读取成功后才发送附件头，使来源版本错误仍能返回 JSON。
 */
export async function sendLineDownload(
  context: RolloutContext,
  revision: string,
  lineNumber: number,
): Promise<void> {
  const { reader, session, response, signal } = context;
  const filePath = session._path;
  const stream = reader.streamLine(filePath, revision, lineNumber, signal);
  const iterator = stream[Symbol.asyncIterator]();
  try {
    let next = await iterator.next();
    if (signal.aborted) return;
    response.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="rollout-line-${lineNumber}.txt"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    while (!next.done) {
      await writeChunkWithBackpressure(response, next.value, signal);
      next = await iterator.next();
    }
    if (!response.destroyed) response.end();
  } catch (error) {
    failDownload(context, error);
  } finally {
    try {
      await iterator.return?.(undefined);
    } catch {
      // 响应已结束；迭代器清理失败不能再次改写响应。
    }
  }
}

function failDownload(context: RolloutContext, error: unknown) {
  const { response, logger, route, requestContext } = context;
  if (!response.headersSent) {
    sendReadError(context, error);
    return;
  }
  if (error instanceof Error && error.name === "AbortError") {
    logger?.emit("request_cancelled", { route }, requestContext);
  } else {
    logger?.emit(
      "request_processing_error",
      { route, ...classifySafeError(error) },
      requestContext,
    );
  }
  response.destroy(error instanceof Error ? error : undefined);
}
