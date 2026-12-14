/** 会话查询的调度入口；响应正文仍在调度槽内完整消费。 */
import type {
  SessionDetailDto,
  SessionViewParams,
  SessionViewResponses,
} from "../types/api.ts";
import {
  detailRequestScheduler,
  type ScheduledRequest,
} from "./detail-request-scheduler.ts";
import type {
  SessionQuery,
  SessionViewOptions,
  StaleSessionResponse,
} from "./session-requests/model.ts";
import { executeSessionView } from "./session-requests/transport.ts";
export { STALE_SESSION_RESPONSE } from "./session-requests/model.ts";
export type {
  SessionQuery,
  SessionViewOptions,
  StaleSessionResponse,
} from "./session-requests/model.ts";
export {
  sessionViewUrl,
  SessionViewError,
} from "./session-requests/protocol.ts";
export function enqueueSessionView<View extends keyof SessionViewResponses>(
  sessionId: string,
  params: SessionViewParams & { view: View },
  options?: SessionViewOptions & { responseType?: "json" },
): ScheduledRequest<SessionViewResponses[View] | StaleSessionResponse>;
export function enqueueSessionView(
  sessionId: string,
  params: SessionQuery | null | undefined,
  options: SessionViewOptions & { responseType: "text" },
): ScheduledRequest<string | StaleSessionResponse>;
export function enqueueSessionView(
  sessionId: string,
  params: SessionQuery | null | undefined,
  options: SessionViewOptions & { responseType: "blob" },
): ScheduledRequest<Blob | StaleSessionResponse>;
export function enqueueSessionView(
  sessionId: string,
  params?: (SessionQuery & { view?: "detail" }) | null,
  options?: SessionViewOptions & { responseType?: "json" },
): ScheduledRequest<SessionDetailDto | StaleSessionResponse>;

export function enqueueSessionView(
  sessionId: string,
  params: SessionQuery | null | undefined,
  {
    signal,
    priority = 0,
    isCurrent = () => true,
    responseType = "json",
  }: SessionViewOptions = {},
): ScheduledRequest<unknown> {
  const options = {
    signal,
    priority,
    isCurrent,
    responseType,
  };
  return detailRequestScheduler.enqueue(
    () => executeSessionView({ sessionId, params, options }),
    { priority },
  );
}
