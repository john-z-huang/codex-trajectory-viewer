import type { SessionDetailDto, SessionViewParams, SessionViewResponses } from "../types/api.ts";
import { property } from "./json-fields.ts";
import { detailRequestScheduler, type ScheduledRequest } from "./detail-request-scheduler.ts";
import { browserLogger, createLogId } from "./logger.ts";

export const STALE_SESSION_RESPONSE = Symbol("stale session response");

export type StaleSessionResponse = typeof STALE_SESSION_RESPONSE;
export type SessionQuery = Readonly<Record<string, unknown>>;
export interface SessionViewOptions {
  signal?: AbortSignal;
  priority?: number;
  isCurrent?: () => boolean;
  responseType?: "json" | "text" | "blob";
  operationId?: string;
  tabId?: string | null;
}
interface RequestReport { status?: number; outcome: string; error_code?: string; network_ms?: number; server_ms?: number; request_id?: string }

const ROUTES: Readonly<Record<string, string>> = Object.freeze({
  detail: "sessions_detail",
  window: "sessions_window",
  page: "sessions_page",
  raw: "sessions_raw",
  download: "sessions_download",
  search: "sessions_search",
  history: "sessions_history",
  "history-search": "sessions_history_search",
});

function monotonicNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}

export function serverDuration(response: { headers?: { get?(name: string): string | null } }): number | undefined {
  const value = response.headers?.get?.("server-timing") ?? "";
  const match = /(?:^|,)\s*app;dur=(\d+(?:\.\d+)?)(?:;|,|$)/i.exec(value);
  if (!match) return undefined;
  const milliseconds = Number(match[1]);
  return Number.isFinite(milliseconds) && milliseconds >= 0 ? Math.round(milliseconds) : undefined;
}

function requestErrorCode(reason: unknown, status?: number): string {
  if (status === 409 || property(reason, "code") === "stale_revision") return "stale_revision";
  if (property(reason, "name") === "AbortError") return "aborted";
  return "internal_error";
}

function responseDegraded(value: unknown): boolean {
  const supplement = property(value, "supplement");
  return Array.isArray(supplement)
    && supplement.some((source: unknown) => property(source, "available") === false || property(source, "status") === "degraded");
}

export class SessionViewError extends Error {
  readonly status: number;
  readonly code: unknown;

  constructor(status: number, code?: unknown, message?: unknown) {
    super(message ? String(message) : `会话读取失败（${status}）`);
    this.name = "SessionViewError";
    this.status = status;
    this.code = code || "request_failed";
  }
}

export function sessionViewUrl(sessionId: string, params?: SessionQuery | null): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null) search.set(key, String(value));
  }
  return `/api/sessions/${encodeURIComponent(sessionId)}?${search.toString()}`;
}

/**
 * Run every session-data request through the shared bounded scheduler. The
 * response body is fully consumed inside the scheduled task, so cancellation
 * cannot release its slot while a stale body is still pending.
 */
export function enqueueSessionView<View extends keyof SessionViewResponses>(
  sessionId: string, params: SessionViewParams & { view: View }, options?: SessionViewOptions & { responseType?: "json" },
): ScheduledRequest<SessionViewResponses[View] | StaleSessionResponse>;
export function enqueueSessionView(
  sessionId: string, params: SessionQuery | null | undefined, options: SessionViewOptions & { responseType: "text" },
): ScheduledRequest<string | StaleSessionResponse>;
export function enqueueSessionView(
  sessionId: string, params: SessionQuery | null | undefined, options: SessionViewOptions & { responseType: "blob" },
): ScheduledRequest<Blob | StaleSessionResponse>;
export function enqueueSessionView(
  sessionId: string, params?: SessionQuery & { view?: "detail" } | null, options?: SessionViewOptions & { responseType?: "json" },
): ScheduledRequest<SessionDetailDto | StaleSessionResponse>;
export function enqueueSessionView(sessionId: string, params: SessionQuery | null | undefined, {
  signal,
  priority = 0,
  isCurrent = () => true,
  responseType = "json",
  operationId = createLogId(),
  tabId,
}: SessionViewOptions = {}): ScheduledRequest<unknown> {
  const view = params?.view;
  const route = ROUTES[String(view)] ?? "sessions_detail";
  const queuedAt = monotonicNow();
  let requestStartedAt: number | null = null;
  let reported = false;

  function report({ status, outcome, error_code, network_ms, server_ms, request_id }: RequestReport): void {
    if (reported) return;
    reported = true;
    browserLogger.log("browser_detail_request", {
      route,
      status,
      queue_ms: Math.max(0, Math.round((requestStartedAt ?? monotonicNow()) - queuedAt)),
      network_ms,
      server_ms,
      outcome,
      error_code,
      operation_id: operationId,
    }, { operation_id: operationId, request_id, tab_id: tabId });
  }

  const task = detailRequestScheduler.enqueue(async () => {
    if (signal?.aborted || !isCurrent()) {
      report({ outcome: signal?.aborted ? "aborted" : "stale", error_code: signal?.aborted ? "aborted" : undefined });
      return STALE_SESSION_RESPONSE;
    }
    requestStartedAt = monotonicNow();
    let status: number | undefined;
    let request_id: string | undefined;
    let server_ms: number | undefined;
    try {
      const headers = { "X-Operation-Id": operationId };
      const response = await fetch(sessionViewUrl(sessionId, params), { cache: "no-store", signal, headers });
      status = response.status;
      request_id = response.headers?.get?.("x-request-id") ?? undefined;
      server_ms = serverDuration(response);
      if (!isCurrent()) {
        report({ status, outcome: "stale", error_code: status === 409 ? "stale_revision" : undefined, network_ms: Math.max(0, Math.round(monotonicNow() - requestStartedAt)), server_ms, request_id });
        return STALE_SESSION_RESPONSE;
      }

      if (!response.ok) {
        let payload: unknown = null;
        try { payload = await response.json(); }
        catch { /* Preserve the HTTP status if a proxy or server returns a non-JSON body. */ }
        if (!isCurrent()) {
          report({ status, outcome: "stale", error_code: status === 409 ? "stale_revision" : undefined, network_ms: Math.max(0, Math.round(monotonicNow() - requestStartedAt)), server_ms, request_id });
          return STALE_SESSION_RESPONSE;
        }
        report({ status, outcome: status === 409 ? "stale" : "failure", error_code: requestErrorCode(null, status), network_ms: Math.max(0, Math.round(monotonicNow() - requestStartedAt)), server_ms, request_id });
        throw new SessionViewError(response.status, property(payload, "code"), property(payload, "error") ?? property(payload, "message"));
      }

      let value: unknown;
      if (responseType === "text") value = await response.text();
      else if (responseType === "blob") value = await response.blob();
      else value = await response.json();
      const network_ms = Math.max(0, Math.round(monotonicNow() - requestStartedAt));
      if (!isCurrent()) {
        report({ status, outcome: "stale", network_ms, server_ms, request_id });
        return STALE_SESSION_RESPONSE;
      }
      report({ status, outcome: responseDegraded(value) ? "degraded" : "success", network_ms, server_ms, request_id });
      return value;
    } catch (reason) {
      report({
        status,
        outcome: property(reason, "name") === "AbortError" ? "aborted" : "failure",
        error_code: requestErrorCode(reason, status),
        network_ms: requestStartedAt === null ? undefined : Math.max(0, Math.round(monotonicNow() - requestStartedAt)),
        server_ms,
        request_id,
      });
      throw reason;
    }
  }, { priority });

  task.promise.catch((reason: unknown) => {
    if (property(reason, "name") === "AbortError") report({ outcome: "aborted", error_code: "aborted" });
  });
  return task;
}
