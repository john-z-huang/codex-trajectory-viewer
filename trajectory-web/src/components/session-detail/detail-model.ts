import type { TimelineProps } from "../timeline/index.ts";
import type { SqliteSupplementProps } from "../sqlite/index.ts";
import type { OpenSession, SessionDestination } from "../../types/session.ts";
import type { SessionMetadataDto, SessionListItem } from "../../types/api.ts";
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
  onOpenSession?: OpenSession;
  destination?: SessionDestination;
  sessions?: readonly SessionListItem[];
}
