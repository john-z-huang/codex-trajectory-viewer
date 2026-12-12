export interface ContentPart {
  kind?: string;
  label?: string;
  text?: string;
}
export interface ProjectionField {
  label: string;
  value: string | null;
}
export interface OriginalLocator {
  revision?: string | number;
  sessionId?: string;
  lineNumber?: number;
}
export interface RolloutLocator extends OriginalLocator {
  lineNumber: number;
}
export interface ProjectionContext {
  revision?: unknown;
  sessionId?: unknown;
}

export interface SubagentActivity {
  id: string | null;
  kind: string | null;
  label: string;
  agentThreadId: string | null;
  agentPath: string | null;
  model: string | null;
  reasoningEffort: string | null;
}

/** The shared display surface does not claim that legacy JSON is normalized. */
export interface TimelineDisplayFields {
  trace?: import("../lib/trajectory/types.ts").Facts & {
    textSlices?: readonly ["output" | "stderr", number, number][];
  };
  lineNumber: number;
  timestamp: unknown;
  kind: string;
  title: unknown;
  text?: unknown;
  markdown?: boolean;
  contentParts?: readonly Readonly<ContentPart>[];
  subagentActivity?: SubagentActivity;
  filterType?: string;
  source?: "sqlite";
  fields?: readonly Readonly<ProjectionField>[];
  warning?: string;
  originalLocator?: OriginalLocator;
  raw?: string;
  record?: unknown;
  rawValue?: unknown;
  oversized?: boolean;
  projectionLimited?: boolean;
  titleTruncated?: boolean;
}

/** Cached page projections are deeply frozen at their concrete display fields. */
export interface PagedRolloutEntry extends Readonly<TimelineDisplayFields> {
  readonly timestamp: string | number | null;
  readonly title: string;
  readonly text?: string;
  readonly originalLocator: Readonly<RolloutLocator>;
  readonly raw?: never;
  readonly record?: never;
  readonly rawValue?: never;
  readonly source?: never;
}
export interface LegacyRolloutEntry extends TimelineDisplayFields {
  raw: string;
  record: unknown;
  originalLocator?: never;
  source?: never;
}
export interface SqliteTimelineEntry extends TimelineDisplayFields {
  source: "sqlite";
  title: string;
  timestamp: string | null;
  fields: ProjectionField[];
  warning: string;
  contentParts: ContentPart[];
  rawValue: unknown;
  originalLocator: { revision: string };
  raw?: never;
  record?: never;
}
export type TimelineEntry =
  PagedRolloutEntry | LegacyRolloutEntry | SqliteTimelineEntry;

export interface SqliteProjection {
  title: string;
  actor: string;
  status: string;
  fields: ProjectionField[];
  blocks: ContentPart[];
  subagentActivity?: SubagentActivity;
  warning: string;
}

export interface BodyCursor {
  pageIndex: number;
  partIndex: number;
  fragmentIndex: number;
}
export interface ReadingState {
  collapsed: boolean;
  rawExpanded: boolean;
  bodyCursor: BodyCursor;
  rawOffset: number;
  rawOffsetHistory: readonly number[];
}
