import { useSessionDetail } from "../../hooks/useSessionDetail.ts";
import type { UseSessionDetailOptions } from "../../hooks/useSessionDetail.ts";
import type { OpenSession, SessionDestination } from "../../types/session.ts";
import type { SessionListItem } from "../../types/api.ts";
import { SessionDetail } from "../session-detail/index.ts";

export interface SessionPanelProps {
  sessionId: string;
  panelId?: string;
  refreshVersion: number;
  operationId?: string;
  active?: boolean;
  onRequestStart?: UseSessionDetailOptions["onRequestStart"];
  onRequestSettled?: UseSessionDetailOptions["onRequestSettled"];
  onOpenSession: OpenSession;
  destination?: SessionDestination;
  sessions?: readonly SessionListItem[];
}

function usePanelState({
  sessionId,
  panelId = sessionId,
  refreshVersion,
  operationId,
  active = false,
  onRequestStart,
  onRequestSettled,
}: SessionPanelProps) {
  const state = useSessionDetail(sessionId, refreshVersion, {
    panelId,
    active,
    operationId,
    onRequestStart,
    onRequestSettled,
  });
  return { state, panelId, active };
}
function InitialPanelState({
  state,
}: {
  state: ReturnType<typeof useSessionDetail>;
}) {
  if (state.error)
    return (
      <div className="tab-state">
        <div className="error-banner" role="alert">
          {state.error}
          <button type="button" onClick={state.retry}>
            刷新
          </button>
        </div>
      </div>
    );
  return (
    <div className="tab-state" role="status">
      {state.loading ? "正在读取会话…" : "会话内容不可用"}
    </div>
  );
}
export function SessionPanel(props: SessionPanelProps) {
  const { state, panelId, active } = usePanelState(props);
  if (!state.detail) return <InitialPanelState state={state} />;
  return (
    <>
      {state.error && (
        <div className="error-banner" role="alert">
          {state.error}
          <button type="button" onClick={state.retry}>
            重试
          </button>
        </div>
      )}
      <SessionDetail
        detail={state.detail}
        sessions={props.sessions}
        destination={props.destination}
        tabId={panelId}
        timeline={state.entries}
        rollout={state.rollout}
        currentLine={state.currentLine}
        pageLoading={state.pageLoading}
        searchLoading={state.searchLoading}
        active={active}
        historyLoading={state.historyLoading}
        historySearchLoading={state.historySearchLoading}
        onNavigateLine={state.loadLine}
        onSearch={state.searchNext}
        onRevisionStale={state.recoverStaleRevision}
        onLoadHistoryPage={state.loadHistoryPage}
        onSearchHistory={state.searchHistory}
        onOpenSession={props.onOpenSession}
      />
    </>
  );
}
