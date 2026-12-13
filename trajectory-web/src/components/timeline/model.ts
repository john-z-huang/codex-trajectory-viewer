import type {
  ChangeEventHandler,
  ComponentProps,
  FormEvent,
  MouseEvent,
} from "react";
import type {
  TimelineDisplayFields,
  BodyCursor,
} from "../../types/timeline.ts";
import type { RolloutMetadataDto } from "../../types/api.ts";
import type { ConversationTypeOption } from "../../types/session.ts";
import type { ScheduledRequest } from "../../lib/detail-request-scheduler.ts";
import type { ConversationTypeFilter } from "../conversation/index.ts";

export type RevisionStaleHandler = (
  line: number,
  revision?: string | number,
) => unknown;

export type RawOffsetMode = "push" | "back";

export interface ContentSummary {
  visibleParts: number;
  characters: number;
  pageCount: number;
  hasMarkdown: boolean;
  paged: boolean;
}

export interface FragmentControlsProps {
  label: string;
  index: number;
  count: number;
  onPrevious: () => void;
  onNext: () => void;
}

export interface EventContentProps {
  entry: TimelineDisplayFields;
  entryId: string;
  summary: ContentSummary;
  cursor: BodyCursor;
  onBodyCursorChange?: (id: string, cursor: BodyCursor) => void;
  full?: boolean;
}

export interface PendingRequest {
  controller: AbortController;
  task: ScheduledRequest<unknown>;
  token: symbol;
}

export interface RawContentProps {
  entry: TimelineDisplayFields;
  sessionId?: string;
  tabId?: string;
  dataSource?: "jsonl" | "history";
  operationId?: string | null;
  offset: number;
  offsetHistory: readonly number[];
  onOffsetChange: (update: {
    line: number;
    offset: number;
    mode: RawOffsetMode;
    operationId: string;
  }) => void;
  onRevisionStale?: RevisionStaleHandler;
  active?: boolean;
}

export interface TimelineEventCardProps {
  logical?: import("./logical-rows.ts").LogicalRow;
  entry: TimelineDisplayFields;
  entryId: string;
  readingKey: number;
  entryIndex: number;
  lineIndex: number;
  totalEntries: number;
  sessionId?: string;
  tabId?: string;
  dataSource?: "jsonl" | "history";
  active?: boolean;
  isLast?: boolean;
  collapsed: boolean;
  rawExpanded: boolean;
  bodyCursor: BodyCursor;
  rawOffset?: number;
  rawOffsetHistory?: readonly number[];
  controlsVisible: boolean;
  registerItem: (key: string, node: HTMLElement | null) => void;
  onToggleCollapse: (
    line: number,
    collapsed: boolean,
    body: HTMLElement | null,
    eventId: string,
  ) => void;
  onRawExpandedChange: (line: number, expanded: boolean) => void;
  onBodyCursorChange: (line: number, cursor: BodyCursor) => void;
  onRawOffsetChange: (
    line: number,
    offset: number,
    mode: RawOffsetMode,
  ) => void;
  onScrollToEntry: (
    event: MouseEvent<HTMLButtonElement>,
    edge: "first" | "last",
  ) => void;
  onRevisionStale?: RevisionStaleHandler;
}
export type Alignment = "start" | "center" | "end";

export type NavigationAction = "jump" | "page";

export interface NavigationOptions {
  operationId?: string;
}

export interface NavigationTargetOptions {
  reveal?: boolean;
  align?: Alignment;
  moveFocus?: boolean;
  action?: NavigationAction;
  operationId?: string;
}
export type NavigateLine = (
  line: number,
  options?: NavigationTargetOptions,
) => void;

export interface PendingNavigation {
  reveal?: boolean;
  lineNumber: number;
  align: Alignment;
  moveFocus: boolean;
  pageRequested: boolean;
  operationId?: string;
}

export interface TimelineProps {
  destination?: import("../../types/session.ts").SessionDestination;
  trajectory?: import("../../lib/trajectory/index.ts").Trajectory;
  progress?: {
    loaded: number;
    loading: boolean;
    error: string | null;
    loadMore?: () => void;
  };
  entries: readonly TimelineDisplayFields[];
  rollout?:
    | (Omit<Partial<RolloutMetadataDto>, "revision"> & {
        revision?: string | number;
      })
    | null;
  currentLine?: number;
  pageLoading?: boolean;
  searchLoading?: boolean;
  sessionId?: string;
  active?: boolean;
  onNavigateLine?: (line: number, options?: NavigationOptions) => unknown;
  onSearch?: (
    query: string,
    afterLine: number,
    options?: NavigationOptions,
  ) => number | null | undefined | Promise<number | null | undefined>;
  onRevisionStale?: RevisionStaleHandler;
  source?: "jsonl" | "sqlite";
  recordTypes?: readonly ConversationTypeOption[];
  tabId?: string;
}

export interface TimelineToolbarProps {
  totalLines: number;
  currentPage: number;
  totalPages: number;
  pageSize: number;
  startLine: number;
  pageLoading: boolean;
  searchLoading: boolean;
  jumpValue: string;
  findQuery: string;
  findStatus: string;
  onJumpValueChange: (value: string) => void;
  onFindQueryChange: ChangeEventHandler<HTMLInputElement>;
  onJumpSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onFindSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onNavigateLine: NavigateLine;
  filterProps: ComponentProps<typeof ConversationTypeFilter>;
  source?: "jsonl" | "sqlite";
}
