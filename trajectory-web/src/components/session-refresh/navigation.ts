import type { Dispatch, RefObject } from "react";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import type {
  SessionTabsState,
  SessionTabsAction,
  SessionDestination,
} from "../../types/session.ts";
import type { SessionListItem } from "../../types/api.ts";
export function sessionNavigation(input: {
  tabState: SessionTabsState;
  dispatchTabs: Dispatch<SessionTabsAction>;
  sessions: SessionListItem[];
  tabOperationIdsRef: RefObject<Map<string, string>>;
}) {
  const { tabState, dispatchTabs, sessions, tabOperationIdsRef } = input;
  const activeTab = tabState.tabs.find(
    (tab) => tab.id === tabState.activeTabId,
  );
  const activeSession = sessions.find(
    (session) => session.id === activeTab?.sessionId,
  );

  function openSession(
    sessionId: string,
    destination?: SessionDestination,
  ): void {
    const existing = tabState.tabs.find(
      (tab) =>
        tab.sessionId === sessionId && tabOperationIdsRef.current.has(tab.id),
    );
    const tabId = existing?.id ?? createLogId();
    const operationId = createLogId();
    if (!existing) tabOperationIdsRef.current.set(tabId, operationId);
    browserLogger.log(
      "browser_tab",
      {
        action: existing ? "reactivate" : "open",
        tab_id: tabId,
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    dispatchTabs({ type: "open", id: tabId, sessionId, destination });
  }

  return { activeTab, activeSession, openSession };
}
