import { createLogId } from "../../lib/logger.ts";
import { property } from "../../lib/json-fields.ts";
import { isStaleRevision } from "./pages.ts";
import type { DetailState, RequestRef } from "./state.ts";

export function prepareRequest(
  state: DetailState,
  ref: RequestRef,
  options: { generation?: number; extraCurrent?: () => boolean } = {},
) {
  const generation = options.generation ?? state.generationRef.current;
  const controller = new AbortController();
  const token = Symbol("detail request");
  const isCurrent = () =>
    state.generationRef.current === generation &&
    ref.current?.token === token &&
    (options.extraCurrent?.() ?? true);
  return { controller, token, isCurrent };
}

export type PreparedRequest = ReturnType<typeof prepareRequest>;
export function requestOptions(
  state: DetailState,
  request: PreparedRequest,
  operationId?: string,
) {
  return {
    signal: request.controller.signal,
    priority: state.activeRef.current ? 1 : 0,
    isCurrent: request.isCurrent,
    operationId: operationId ?? createLogId(),
    tabId: state.panelId,
  };
}

export function clearRequest(ref: RequestRef, request: PreparedRequest) {
  if (ref.current?.token === request.token) ref.current = null;
}

export function requestOutcome(reason: unknown) {
  if (property(reason, "name") === "AbortError") return "cancelled";
  if (isStaleRevision(reason)) return "stale";
  return "failure";
}
