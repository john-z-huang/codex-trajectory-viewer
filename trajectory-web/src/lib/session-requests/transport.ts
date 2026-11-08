import { property } from "../json-fields.ts";
import { sessionViewUrl, SessionViewError } from "./protocol.ts";
import {
  STALE_SESSION_RESPONSE,
  type ActiveViewOptions,
  type SessionQuery,
} from "./model.ts";
import type { SessionRequestReporter } from "./reporter.ts";
interface ViewRequest {
  sessionId: string;
  params: SessionQuery | null | undefined;
  options: ActiveViewOptions;
  reporter: SessionRequestReporter;
}
async function readSuccess(
  response: Response,
  responseType: ActiveViewOptions["responseType"],
): Promise<unknown> {
  if (responseType === "text") return response.text();
  if (responseType === "blob") return response.blob();
  return response.json();
}
async function readFailure(
  response: Response,
  request: ViewRequest,
): Promise<unknown> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    /* 非 JSON 错误正文不能覆盖原 HTTP 状态。 */
  }
  if (!request.options.isCurrent()) {
    request.reporter.stale();
    return STALE_SESSION_RESPONSE;
  }
  request.reporter.rejected();
  throw new SessionViewError(
    response.status,
    property(payload, "code"),
    property(payload, "error") ?? property(payload, "message"),
  );
}
export async function executeSessionView(
  request: ViewRequest,
): Promise<unknown> {
  const { sessionId, params, options, reporter } = request;
  if (options.signal?.aborted || !options.isCurrent()) {
    reporter.preflight(Boolean(options.signal?.aborted));
    return STALE_SESSION_RESPONSE;
  }
  reporter.start();
  try {
    const response = await fetch(sessionViewUrl(sessionId, params), {
      cache: "no-store",
      signal: options.signal,
      headers: { "X-Operation-Id": options.operationId },
    });
    return await consumeResponse(response, request);
  } catch (reason) {
    reporter.failure(reason);
    throw reason;
  }
}

async function consumeResponse(
  response: Response,
  request: ViewRequest,
): Promise<unknown> {
  const { options, reporter } = request;
  reporter.received(response);
  if (!options.isCurrent()) {
    reporter.stale();
    return STALE_SESSION_RESPONSE;
  }
  if (!response.ok) return await readFailure(response, request);
  const value = await readSuccess(response, options.responseType);
  if (!options.isCurrent()) {
    reporter.stale();
    return STALE_SESSION_RESPONSE;
  }
  reporter.success(value);
  return value;
}
