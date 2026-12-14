import type { SqliteSourceDto } from "../../types/api.ts";
import type { TokenObservation } from "./token-fields.ts";
import type {
  TimelineDisplayFields,
  ContentPart,
  SubagentActivity,
} from "../../types/timeline.ts";

export type ActivityKind =
  | "user"
  | "assistant"
  | "reasoning"
  | "tool"
  | "file"
  | "hook"
  | "delegation"
  | "context"
  | "unknown";
export type Phase =
  | "request"
  | "begin"
  | "end"
  | "return"
  | "start"
  | "complete"
  | "snapshot"
  | "content";
export type Boundary = "start" | "end" | "interrupt" | "summary";
export interface Facts {
  type: string;
  taggedUserMessage?: boolean;
  messagePhase?: string;
  messageRole?: string;
  messageDelivery?: string;
  searchQuery?: string;
  executionRunId?: string;
  attemptId?: string;
  rolledBackTurns?: number;
  promptDropped?: boolean;
  model?: string;
  reasoningEffort?: string;
  token?: TokenObservation;
  inheritedContext?: boolean;
  itemType?: string;
  threadId?: string;
  turnId?: string;
  parentTurnId?: string;
  rootTurnId?: string;
  itemId?: string;
  callId?: string;
  runId?: string;
  name?: string;
  occurredAt?: string;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  status?: string;
  exitCode?: number;
  success?: boolean;
  error?: string;
  arguments?: string;
  command?: string;
  output?: string;
  changes?: string;
  stderr?: string;
  body?: string;
  delegation?: SubagentActivity;
  identityConflict?: boolean;
}
export interface EvidenceRelation {
  targetId: string;
  label: string;
  kind: "representation" | "phase" | "cause";
}
export interface EvidenceEvent {
  id: string;
  sessionId: string;
  threadId: string | null;
  turnId: string | null;
  source: "jsonl" | "sqlite";
  locator: {
    position: number;
    revision?: string | number;
    database?: string;
    table?: string;
    page?: number;
  };
  timestamp: string | null;
  entry: TimelineDisplayFields;
  facts: Facts;
  kind: ActivityKind;
  phase: Phase;
  boundary?: Boundary;
  relations: EvidenceRelation[];
  activityKey?: string;
  userProjectionKey?: string;
  routedCommand?: boolean;
  ambiguousIdentity?: boolean;
}
export interface Lifecycle {
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  status: string;
  warnings: string[];
}
export interface LogicalActivity extends Lifecycle {
  id: string;
  threadId: string | null;
  turnId: string | null;
  kind: ActivityKind;
  input: ContentPart[];
  output: ContentPart[];
  exitCode: number | null;
  error: string | null;
  returned: boolean;
  executionEnded: boolean;
  inference?: { status: string; basis: EvidenceEvent[] };
  events: EvidenceEvent[];
  relations: EvidenceRelation[];
  display: TimelineDisplayFields;
}
export interface TurnGroup {
  id: string;
  title: string;
  isTurn: boolean;
  threadId: string | null;
  turnId: string | null;
  events: EvidenceEvent[];
}
export interface LogicalTurn extends TurnGroup, Lifecycle {
  rootTurnId: string | null;
  parentTurnId: string | null;
  boundaries: EvidenceEvent[];
  activities: LogicalActivity[];
}
export type EvidenceGroup = LogicalTurn;
export interface EvidenceInput {
  sessionId?: string;
  threadId?: string;
  revision?: string | number;
  supplementRevision?: string;
  entries: readonly TimelineDisplayFields[];
  sources: readonly SqliteSourceDto[];
  historyEntries?: readonly TimelineDisplayFields[];
  historyPageSize?: number;
  rolloutComplete: boolean;
  historyComplete: boolean;
  mode?: "jsonl" | "sqlite" | "both";
}
export interface ChildRunScope {
  parentTurnId: string | null;
  childTurnId: string | null;
  from: string | null;
  until: string | null;
  multiple: boolean;
  split: boolean;
  untilExclusive: boolean;
}
export interface Delegation {
  threadId: string;
  events: EvidenceEvent[];
  scope: ChildRunScope;
}
