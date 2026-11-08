import { SessionSidebar } from "./sidebar/index.ts";
import { SessionWorkspace } from "./workspace/index.ts";
import { useSessionViewer } from "./session-refresh/index.ts";
export function SessionViewer() {
  const state = useSessionViewer();
  return (
    <main className="app-shell">
      <SessionSidebar
        sessions={state.sessions}
        activeSessionId={state.activeTab?.sessionId}
        onOpenSession={state.openSession}
        onRefresh={() => state.refresh()}
        loading={state.loading}
      />
      <SessionWorkspace
        sessions={state.sessions}
        tabState={state.tabState}
        dispatchTabs={state.dispatchTabs}
        activeSession={state.activeSession}
        activeTabId={state.activeTab?.id}
        refreshVersion={state.refreshVersion}
        operationIdForTab={(tabId) =>
          state.tabOperationIdsRef.current.get(tabId)
        }
        loading={state.loading}
        error={state.error}
        onRefresh={() => state.refresh()}
        onOpenSession={state.openSession}
        onRequestStart={state.onPanelRequestStart}
        onRequestSettled={state.onPanelRequestSettled}
        onPanelClosed={state.onPanelClosed}
      />
    </main>
  );
}
