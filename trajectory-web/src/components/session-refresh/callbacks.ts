import { useCallback } from "react";
import type { SessionRequestOutcome } from "../../hooks/useSessionDetail.ts";
import type { RefreshState } from "./state.ts";
export function useOnPanelRequestStart(state: RefreshState) {
  const { setRefreshBatch } = state;
  const onPanelRequestStart = useCallback(
    (version: number, panelId: string, requestToken: symbol) => {
      setRefreshBatch((current) => {
        if (
          current.id !== version ||
          current.pending.get(panelId) === requestToken
        )
          return current;
        if (
          current.listSettled &&
          current.pending.size === 0 &&
          !current.pending.has(panelId)
        )
          return current;
        const pending = new Map(current.pending);
        pending.set(panelId, requestToken);
        return { ...current, pending };
      });
    },
    [],
  );

  return onPanelRequestStart;
}
export function useOnPanelRequestSettled(state: RefreshState) {
  const { setRefreshBatch } = state;
  const onPanelRequestSettled = useCallback(
    (
      version: number,
      panelId: string,
      requestToken: symbol,
      outcome: SessionRequestOutcome = "success",
    ) => {
      setRefreshBatch((current) => {
        if (
          current.id !== version ||
          current.pending.get(panelId) !== requestToken
        )
          return current;
        const pending = new Map(current.pending);
        pending.delete(panelId);
        return {
          ...current,
          pending,
          detailOutcomes: [...current.detailOutcomes, outcome],
        };
      });
    },
    [],
  );

  return onPanelRequestSettled;
}
export function useOnPanelClosed(state: RefreshState) {
  const { setRefreshBatch, tabOperationIdsRef } = state;
  const onPanelClosed = useCallback((panelId: string) => {
    tabOperationIdsRef.current.delete(panelId);
    setRefreshBatch((current) => {
      if (!current.pending.has(panelId)) return current;
      const pending = new Map(current.pending);
      pending.delete(panelId);
      return {
        ...current,
        pending,
        detailOutcomes: [...current.detailOutcomes, "cancelled" as const],
      };
    });
  }, []);

  return onPanelClosed;
}
