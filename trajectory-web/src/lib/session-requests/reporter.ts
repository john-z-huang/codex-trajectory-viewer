import { property } from "../json-fields.ts";
import { browserLogger } from "../logger.ts";
import {
  monotonicNow,
  requestErrorCode,
  responseDegraded,
  serverDuration,
} from "./protocol.ts";
import type {
  ActiveViewOptions,
  SessionQuery,
  RequestReport,
} from "./model.ts";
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

export class SessionRequestReporter {
  private readonly route: string;
  private readonly queuedAt = monotonicNow();
  private startedAt: number | null = null;
  private reported = false;
  private status: number | undefined;
  private requestId: string | undefined;
  private serverMs: number | undefined;
  constructor(
    params: SessionQuery | null | undefined,
    private readonly options: ActiveViewOptions,
  ) {
    this.route = ROUTES[String(params?.view)] ?? "sessions_detail";
  }
  start(): void {
    this.startedAt = monotonicNow();
  }
  received(response: Response): void {
    this.status = response.status;
    this.requestId = response.headers?.get?.("x-request-id") ?? undefined;
    this.serverMs = serverDuration(response);
  }
  private report(report: RequestReport): void {
    if (this.reported) return;
    this.reported = true;
    browserLogger.log(
      "browser_detail_request",
      {
        route: this.route,
        status: report.status,
        queue_ms: Math.max(
          0,
          Math.round((this.startedAt ?? monotonicNow()) - this.queuedAt),
        ),
        network_ms: report.network_ms,
        server_ms: report.server_ms,
        outcome: report.outcome,
        error_code: report.error_code,
        operation_id: this.options.operationId,
      },
      {
        operation_id: this.options.operationId,
        request_id: report.request_id,
        tab_id: this.options.tabId,
      },
    );
  }
  private network(outcome: string, errorCode?: string): void {
    this.report({
      status: this.status,
      outcome,
      error_code: errorCode,
      network_ms:
        this.startedAt === null
          ? undefined
          : Math.max(0, Math.round(monotonicNow() - this.startedAt)),
      server_ms: this.serverMs,
      request_id: this.requestId,
    });
  }
  preflight(aborted: boolean): void {
    this.report({
      outcome: aborted ? "aborted" : "stale",
      error_code: aborted ? "aborted" : undefined,
    });
  }
  stale(): void {
    this.network("stale", this.status === 409 ? "stale_revision" : undefined);
  }
  rejected(): void {
    this.network(
      this.status === 409 ? "stale" : "failure",
      requestErrorCode(null, this.status),
    );
  }
  success(value: unknown): void {
    this.network(responseDegraded(value) ? "degraded" : "success");
  }
  failure(reason: unknown): void {
    this.network(
      property(reason, "name") === "AbortError" ? "aborted" : "failure",
      requestErrorCode(reason, this.status),
    );
  }

  cancelled(): void {
    this.report({ outcome: "aborted", error_code: "aborted" });
  }
}
