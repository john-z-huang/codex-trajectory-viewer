import { normalizeSessionAgents } from "../../lib/session-identity.ts";
import { property } from "../../lib/json-fields.ts";
import { serverDuration } from "../../lib/session-view-requests.ts";
import type { SessionSummaryDto, SessionListItem } from "../../types/api.ts";
import { now, reportList, type ListReport } from "./reports.ts";
interface Receiver {
  isCurrent(): boolean;
  setSessions(items: SessionListItem[]): void;
  setError(message: string): void;
}
export async function readSessionList(
  input: { controller: AbortController; operationId: string },
  receiver: Receiver,
): Promise<ListReport> {
  const { operationId } = input;
  const report: ListReport = {
    startedAt: now(),
    outcome: "failure",
    resultCount: 0,
    operationId,
  };
  try {
    await fetchAndApply(input, receiver, report);
  } catch (reason) {
    reportFailure(reason, receiver, report);
  } finally {
    reportList(report);
  }
  return report;
}

async function fetchAndApply(
  input: { controller: AbortController; operationId: string },
  receiver: Receiver,
  report: ListReport,
) {
  const { controller, operationId } = input;
  const response = await fetch("/api/sessions", {
    cache: "no-store",
    signal: controller.signal,
    headers: { "X-Operation-Id": operationId },
  });
  recordResponse(report, response);
  if (!receiver.isCurrent()) {
    report.outcome = controller.signal.aborted ? "aborted" : "stale";
    return report;
  }
  if (!response.ok) throw new Error(`会话列表读取失败（${response.status}）`);
  const payload: unknown = await response.json();
  const items = normalizeSessionAgents<SessionSummaryDto>(payload);
  if (!receiver.isCurrent()) {
    report.outcome = controller.signal.aborted ? "aborted" : "stale";
    return report;
  }
  report.outcome = "success";
  report.resultCount = items.length;
  receiver.setSessions(items);
}
function reportFailure(
  reason: unknown,
  receiver: Receiver,
  report: ListReport,
) {
  report.outcome =
    property(reason, "name") === "AbortError" ? "aborted" : "failure";
  if (receiver.isCurrent() && property(reason, "name") !== "AbortError") {
    const message = property(reason, "message");
    receiver.setError(
      typeof message === "string" && message ? message : "会话列表读取失败",
    );
  }
}

function recordResponse(report: ListReport, response: Response) {
  report.status = response.status;
  report.requestId = response.headers?.get?.("x-request-id") ?? undefined;
  report.serverMs = serverDuration(response);
}
