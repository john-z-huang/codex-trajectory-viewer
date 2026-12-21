import { useState, useRef } from "react";
import type { SessionListItem } from "../../types/api.ts";
import type { RefreshBatch } from "./batch.ts";
export function useRefreshState() {
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [pinnedProjects, setPinnedProjects] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [refreshBatch, setRefreshBatch] = useState<RefreshBatch>({
    id: 0,
    listSettled: true,
    pending: new Map(),
  });
  const initialLoadStarted = useRef(false);
  const batchIdRef = useRef(0);
  const listControllerRef = useRef<AbortController | null>(null);
  return {
    sessions,
    setSessions,
    pinnedProjects,
    setPinnedProjects,
    error,
    setError,
    refreshVersion,
    setRefreshVersion,
    refreshBatch,
    setRefreshBatch,
    initialLoadStarted,
    batchIdRef,
    listControllerRef,
  };
}
export type RefreshState = ReturnType<typeof useRefreshState>;
