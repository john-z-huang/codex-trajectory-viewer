import type { SqliteSourceDto } from "../../types/api.ts";
import type {
  LegacyRolloutEntry,
  TimelineDisplayFields,
} from "../../types/timeline.ts";

export interface UnifiedRelation {
  targetId: string;
  label: string;
}
export interface UnifiedEvent {
  id: string;
  source: "jsonl" | "sqlite";
  timestamp: string | null;
  entry: TimelineDisplayFields;
  turnId: string | null;
  relations: UnifiedRelation[];
}
export interface UnifiedGroup {
  id: string;
  title: string;
  turnId: string | null;
  events: UnifiedEvent[];
}
export interface UnifiedInput {
  entries: readonly LegacyRolloutEntry[];
  sources: readonly SqliteSourceDto[];
  rolloutComplete: boolean;
  historyComplete: boolean;
}
export interface EventEvidence extends UnifiedEvent {
  type: string;
  callId: string | null;
  itemId: string | null;
  callRole: "call" | "result" | null;
  order: number;
}
