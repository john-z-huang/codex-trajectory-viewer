import { property } from "../json-fields.ts";
import { sessionViewUrl, SessionViewError } from "./protocol.ts";
import {
  STALE_SESSION_RESPONSE,
  type ActiveViewOptions,
  type SessionQuery,
} from "./model.ts";
interface ViewRequest {
  sessionId: string;
  params: SessionQuery | null | undefined;
  options: ActiveViewOptions;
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
    return STALE_SESSION_RESPONSE;
  }
  throw new SessionViewError(
    response.status,
    property(payload, "code"),
    property(payload, "error") ?? property(payload, "message"),
  );
}
export async function executeSessionView(
  request: ViewRequest,
): Promise<unknown> {
  const { sessionId, params, options } = request;
  if (options.signal?.aborted || !options.isCurrent()) {
    return STALE_SESSION_RESPONSE;
  }
  const response = await fetch(sessionViewUrl(sessionId, params), {
    cache: "no-store",
    signal: options.signal,
  });
  return consumeResponse(response, request);
}

async function consumeResponse(
  response: Response,
  request: ViewRequest,
): Promise<unknown> {
  const { options } = request;
  if (!options.isCurrent()) {
    return STALE_SESSION_RESPONSE;
  }
  if (!response.ok) return await readFailure(response, request);
  const value = await readSuccess(response, options.responseType);
  if (!options.isCurrent()) {
    return STALE_SESSION_RESPONSE;
  }
  return value;
}
