import type {
  HistorySearchDto,
  RolloutMetadataDto,
  SessionMetadataDto,
} from "../../types/api.ts";
import type { PagedRolloutEntry } from "../../types/timeline.ts";
import type { ScheduledRequest } from "../../lib/detail-request-scheduler.ts";
import type { RolloutPageCache } from "../../lib/rollout-page-cache.ts";
export interface RequestContext {
  operationId?: string;
}
export type SessionRequestOutcome =
  "success" | "failure" | "cancelled" | "stale" | "degraded";
export interface UseSessionDetailOptions {
  panelId?: string;
  active?: boolean;
  operationId?: string;
  onRequestStart?: (version: number, panelId: string, token: symbol) => void;
  onRequestSettled?: (
    version: number,
    panelId: string,
    token: symbol,
    outcome: SessionRequestOutcome,
  ) => void;
}
export interface SessionDetailState {
  detail: SessionMetadataDto | null;
  rollout: RolloutMetadataDto | null;
  entries: readonly PagedRolloutEntry[];
  currentLine: number;
  loading: boolean;
  pageLoading: boolean;
  searchLoading: boolean;
  error: string;
  historyLoading: boolean;
  historySearchLoading: boolean;
}
export interface SessionDetailResult extends SessionDetailState {
  loadLine(line: number, context?: RequestContext): Promise<boolean>;
  searchNext(
    query: string,
    afterLine?: number,
    context?: RequestContext,
  ): Promise<number | null | undefined>;
  loadHistoryPage(page: number, context?: RequestContext): Promise<void>;
  searchHistory(
    query: string,
    afterIndex?: number,
    context?: RequestContext,
  ): Promise<HistorySearchDto | undefined>;
  recoverStaleRevision(
    line?: number,
    revision?: string | number,
  ): Promise<boolean>;
  retry(): void;
}
export interface RequestToken {
  token: symbol;
  controller?: AbortController;
  task?: Pick<ScheduledRequest<unknown>, "cancel" | "setPriority">;
}
export interface WindowRequestOptions {
  notify?: boolean;
  forceClear?: boolean;
  preserveSearch?: boolean;
}
export type PageCache = RolloutPageCache<PagedRolloutEntry[]>;
