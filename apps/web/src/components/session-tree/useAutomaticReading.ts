import { useEffect, useState } from "react";
import type { useSessionEvidence } from "../session-evidence/index.ts";

export function useExpandedBranch(expand: boolean) {
  const [open, setOpen] = useState(false);
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (expand) {
      setOpen(true);
      setEntered(true);
    }
  }, [expand]);
  return {
    open,
    entered,
    toggle(value: boolean) {
      setOpen(value);
      if (value) setEntered(true);
    },
  };
}

export function useAutomaticReading(
  data: ReturnType<typeof useSessionEvidence>,
  enabled: boolean,
) {
  useEffect(() => {
    const complete = data.rolloutComplete && data.historyComplete;
    if (enabled && !data.loading && !data.error && !complete) data.loadMore();
  }, [
    enabled,
    data.loading,
    data.error,
    data.rolloutComplete,
    data.historyComplete,
    data.loadedLines,
    data.nextHistoryPage,
    data.loadMore,
  ]);
}
