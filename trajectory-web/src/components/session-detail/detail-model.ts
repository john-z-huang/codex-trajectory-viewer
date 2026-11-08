import type { TimelineProps } from "../timeline/index.ts";
import type { SqliteSupplementProps } from "../sqlite/index.ts";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";
export interface SessionDetailProps
  extends
    Pick<
      TimelineProps,
      | "tabId"
      | "rollout"
      | "currentLine"
      | "pageLoading"
      | "searchLoading"
      | "active"
      | "onNavigateLine"
      | "onSearch"
      | "onRevisionStale"
    >,
    Pick<
      SqliteSupplementProps,
      | "historyLoading"
      | "historySearchLoading"
      | "onLoadHistoryPage"
      | "onSearchHistory"
    > {
  detail: SessionMetadataDto;
  timeline: readonly TimelineDisplayFields[];
  onOpenSession?: (sessionId: string) => void;
}
