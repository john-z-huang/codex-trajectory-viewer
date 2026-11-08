import { useRef, useState, type RefObject } from "react";
import type {
  RolloutMetadataDto,
  SessionMetadataDto,
} from "../../types/api.ts";
import type { PagedRolloutEntry } from "../../types/timeline.ts";
import { createRolloutPageCache } from "../../lib/rollout-page-cache.ts";
import type {
  PageCache,
  RequestToken,
  UseSessionDetailOptions,
} from "./model.ts";

function useViewState() {
  const [detail, setDetail] = useState<SessionMetadataDto | null>(null);
  const [rollout, setRollout] = useState<RolloutMetadataDto | null>(null);
  const [entries, setEntries] = useState<readonly PagedRolloutEntry[]>([]);
  const [currentLine, setCurrentLine] = useState(1);
  const [loading, setLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(true);
  const [searchLoading, setSearchLoading] = useState(false);
  const [error, setError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearchLoading, setHistorySearchLoading] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);

  return {
    detail,
    setDetail,
    rollout,
    setRollout,
    entries,
    setEntries,
    currentLine,
    setCurrentLine,
    loading,
    setLoading,
    pageLoading,
    setPageLoading,
    searchLoading,
    setSearchLoading,
    error,
    setError,
    historyLoading,
    setHistoryLoading,
    historySearchLoading,
    setHistorySearchLoading,
    retryVersion,
    setRetryVersion,
  };
}

function useRequestRefs() {
  const generationRef = useRef(0);
  const windowRequestRef = useRef<RequestToken | null>(null);
  const pageRequestRef = useRef<RequestToken | null>(null);
  const searchRequestRef = useRef<RequestToken | null>(null);
  const historyRequestRef = useRef<RequestToken | null>(null);
  const historySearchRequestRef = useRef<RequestToken | null>(null);
  const historyGenerationRef = useRef(0);
  const searchOperationRef = useRef(0);
  return {
    generationRef,
    windowRequestRef,
    pageRequestRef,
    searchRequestRef,
    historyRequestRef,
    historySearchRequestRef,
    historyGenerationRef,
    searchOperationRef,
  };
}

function useReadingState() {
  const cacheRef = useRef<PageCache | null>(null);
  if (!cacheRef.current)
    cacheRef.current = createRolloutPageCache<PagedRolloutEntry[]>();
  const currentRolloutRef = useRef<RolloutMetadataDto | null>(null);
  const anchorLineRef = useRef(1);
  return { cache: cacheRef.current, currentRolloutRef, anchorLineRef };
}

export function useDetailState(
  sessionId: string,
  refreshVersion: number,
  options: UseSessionDetailOptions,
) {
  const view = useViewState();
  const requests = useRequestRefs();
  const reading = useReadingState();
  const activeRef = useRef(options.active ?? true);
  const callbacksRef = useRef({
    onRequestStart: options.onRequestStart,
    onRequestSettled: options.onRequestSettled,
  });
  activeRef.current = options.active ?? true;
  callbacksRef.current = {
    onRequestStart: options.onRequestStart,
    onRequestSettled: options.onRequestSettled,
  };
  reading.currentRolloutRef.current = view.rollout;
  return {
    ...view,
    ...requests,
    ...reading,
    activeRef,
    callbacksRef,
    sessionId,
    refreshVersion,
    panelId: options.panelId ?? sessionId,
    active: options.active ?? true,
    operationId: options.operationId,
  };
}

export type DetailState = ReturnType<typeof useDetailState>;
export interface Cancellations {
  cancelPage(): void;
  cancelSearch(): void;
  cancelHistorySearch(): void;
}
export type DetailContext = DetailState & Cancellations;
export type RequestRef = RefObject<RequestToken | null>;
