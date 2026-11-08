import type { SessionRequestOutcome } from "../../hooks/useSessionDetail.ts";
export type ListRequestOutcome = "success" | "failure" | "aborted" | "stale";
export interface RefreshBatch {
  id: number;
  operationId: string | null;
  listSettled: boolean;
  pending: Map<string, symbol>;
  detailOutcomes: SessionRequestOutcome[];
  startedAt?: number;
  listOutcome?: ListRequestOutcome | null;
  resultCount?: number;
}

export function refreshOutcome(batch: RefreshBatch) {
  if (batch.listOutcome !== "success")
    return batch.listOutcome === "aborted" ? "cancelled" : "failure";
  const outcomes = batch.detailOutcomes ?? [];
  if (outcomes.includes("failure")) return "failure";
  if (outcomes.includes("degraded")) return "degraded";
  if (outcomes.includes("stale")) return "stale";
  return "success";
}
