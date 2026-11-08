import { browserLogger } from "../../lib/logger.ts";
import {
  refreshOutcome,
  type RefreshBatch,
  type ListRequestOutcome,
} from "./batch.ts";
export function now() {
  return globalThis.performance?.now?.() ?? Date.now();
}
export function reportRefresh(batch: RefreshBatch, cancelled = false) {
  const outcome = cancelled ? "cancelled" : refreshOutcome(batch);
  let action = "success";
  if (cancelled) action = "cancel";
  else if (outcome === "failure") action = "failure";
  browserLogger.log(
    "browser_refresh",
    {
      action,
      outcome,
      duration_ms: Math.max(0, Math.round(now() - (batch.startedAt ?? NaN))),
      result_count: batch.resultCount,
      operation_id: batch.operationId,
    },
    { operation_id: batch.operationId },
  );
}
export interface ListReport {
  status?: number;
  requestId?: string;
  serverMs?: number;
  startedAt: number;
  outcome: ListRequestOutcome;
  resultCount: number;
  operationId: string;
}
function listErrorCode(outcome: ListRequestOutcome) {
  if (outcome === "aborted") return "aborted";
  if (outcome === "failure") return "internal_error";
  return undefined;
}
export function reportList(report: ListReport) {
  const networkMs = Math.max(0, Math.round(now() - report.startedAt));
  browserLogger.log(
    "browser_list_request",
    {
      status: report.status,
      duration_ms: networkMs,
      queue_ms: 0,
      network_ms: networkMs,
      server_ms: report.serverMs,
      outcome: report.outcome,
      error_code: listErrorCode(report.outcome),
      result_count:
        report.outcome === "success" ? report.resultCount : undefined,
      operation_id: report.operationId,
    },
    { operation_id: report.operationId, request_id: report.requestId },
  );
}
