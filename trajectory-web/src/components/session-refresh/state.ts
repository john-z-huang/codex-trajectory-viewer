import { useState, useRef } from "react";
import type { SessionListItem } from "../../types/api.ts";
import type { RefreshBatch } from "./batch.ts";
export function useRefreshState() {
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [error, setError] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [refreshBatch, setRefreshBatch] = useState<RefreshBatch>({
    id: 0,
    operationId: null,
    listSettled: true,
    pending: new Map(),
    detailOutcomes: [],
  });
  const initialLoadStarted = useRef(false);
  const batchIdRef = useRef(0);
  const listControllerRef = useRef<AbortController | null>(null);
  const tabOperationIdsRef = useRef(new Map<string, string>());
  const completedRefreshIdRef = useRef<string | null>(null);
  return {
    sessions,
    setSessions,
    error,
    setError,
    refreshVersion,
    setRefreshVersion,
    refreshBatch,
    setRefreshBatch,
    initialLoadStarted,
    batchIdRef,
    listControllerRef,
    tabOperationIdsRef,
    completedRefreshIdRef,
  };
}
export type RefreshState = ReturnType<typeof useRefreshState>;
