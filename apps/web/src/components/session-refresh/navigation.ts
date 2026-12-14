import type { Dispatch } from "react";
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
}) {
  const { tabState, dispatchTabs, sessions } = input;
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
    dispatchTabs({
      type: "open",
      id: crypto.randomUUID(),
      sessionId,
      destination,
    });
  }

  return { activeTab, activeSession, openSession };
}
