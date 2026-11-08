import { useReducer } from "react";
import {
  createEmptySessionTabs,
  sessionTabsReducer,
} from "../../lib/session-tabs.ts";
import { useSessionRefresh } from "./useSessionRefresh.ts";
import { sessionNavigation } from "./navigation.ts";
export function useSessionViewer() {
  const [tabState, dispatchTabs] = useReducer(
    sessionTabsReducer,
    undefined,
    createEmptySessionTabs,
  );
  const refresh = useSessionRefresh(tabState.tabs);
  const navigation = sessionNavigation({
    tabState,
    dispatchTabs,
    sessions: refresh.sessions,
    tabOperationIdsRef: refresh.tabOperationIdsRef,
  });
  return { ...refresh, ...navigation, tabState, dispatchTabs };
}
