import type { AggregateRow } from "../aggregate/model.ts";
import { isModelBoundary, isSessionMeta } from "../token-fields.ts";
import type { EvidenceEvent } from "../types.ts";

export interface TokenRow extends Pick<
  AggregateRow,
  "id" | "activity" | "turn" | "rootId" | "delegationId"
> {
  agent: Pick<
    AggregateRow["agent"],
    "threadId" | "depth" | "guardian" | "identity"
  >;
}
export interface Point {
  row: TokenRow;
  event: EvidenceEvent;
  position: number;
}
export function discontinuity({ entry, facts, boundary }: EvidenceEvent) {
  return (
    !!boundary ||
    entry.warning ||
    entry.kind === "invalid" ||
    entry.projectionLimited ||
    entry.oversized ||
    isSessionMeta(facts.type) ||
    isModelBoundary(facts.type) ||
    [
      "turn_context",
      "compacted",
      "context_compacted",
      "thread_rolled_back",
      "session_configured",
    ].includes(facts.type)
  );
}
export interface ThreadEvents {
  revisions: Set<EvidenceEvent["locator"]["revision"]>;
  points: Point[];
}
export function collectTokenPoint(
  thread: ThreadEvents,
  row: TokenRow,
  event: EvidenceEvent,
) {
  if (event.source !== "jsonl") return;
  thread.revisions.add(event.locator.revision);
  if (event.facts.token || discontinuity(event))
    thread.points.push({ row, event, position: event.locator.position });
}
