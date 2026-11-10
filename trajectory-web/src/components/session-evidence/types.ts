import type { SqliteSourceDto } from "../../types/api.ts";
import type {
  LegacyRolloutEntry,
  TimelineDisplayFields,
} from "../../types/timeline.ts";

export interface EvidenceRelation {
  targetId: string;
  label: string;
}
export interface EvidenceEvent {
  id: string;
  source: "jsonl" | "sqlite";
  timestamp: string | null;
  entry: TimelineDisplayFields;
  turnId: string | null;
  relations: EvidenceRelation[];
}
export interface EvidenceGroup {
  id: string;
  title: string;
  turnId: string | null;
  events: EvidenceEvent[];
}
export interface EvidenceInput {
  entries: readonly LegacyRolloutEntry[];
  sources: readonly SqliteSourceDto[];
  rolloutComplete: boolean;
  historyComplete: boolean;
}
export interface EventEvidence extends EvidenceEvent {
  type: string;
  callId: string | null;
  itemId: string | null;
  callRole: "call" | "result" | null;
  order: number;
}
