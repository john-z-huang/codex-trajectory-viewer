import { useEffect, useState } from "react";
import { useSessionDetail } from "../../hooks/useSessionDetail.ts";
import type { UseSessionDetailOptions } from "../../hooks/useSessionDetail.ts";
import type { OpenSession, SessionDestination } from "../../types/session.ts";
import type { HistoryPage, SessionListItem } from "../../types/api.ts";
import { SessionDetail } from "../session-detail/index.ts";

export interface SessionPanelProps {
  sessionId: string;
  panelId?: string;
  refreshVersion: number;
  active?: boolean;
  onRequestStart?: UseSessionDetailOptions["onRequestStart"];
  onRequestSettled?: UseSessionDetailOptions["onRequestSettled"];
  onRelatedSessions?(detail: HistoryPage): void;
  onOpenSession: OpenSession;
  destination?: SessionDestination;
  sessions?: readonly SessionListItem[];
}

function usePanelState({
  sessionId,
  panelId = sessionId,
  refreshVersion,
  active = false,
  onRequestStart,
  onRequestSettled,
}: SessionPanelProps) {
  const state = useSessionDetail(sessionId, refreshVersion, {
    panelId,
    active,
    onRequestStart,
    onRequestSettled,
  });
  return { state, active };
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
  const { state, active } = usePanelState(props);
  const [cleared, setCleared] = useState<SessionDestination>();
  const { destination, onRelatedSessions } = props;
  const { detail } = state;
  useEffect(() => {
    if (detail?.relatedSessions?.length) onRelatedSessions?.(detail);
  }, [detail, onRelatedSessions]);
  const linkedTurn =
    destination && destination !== cleared && "rootTurnId" in destination
      ? destination
      : undefined;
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
        linkedTurn={linkedTurn}
        clearLink={() => setCleared(destination)}
        sessions={props.sessions ?? []}
        active={active}
        onOpenSession={props.onOpenSession}
        loadMore={state.loadMore}
        loading={state.loading}
        pageError={state.error}
        cancelled={state.cancelled}
        cancel={state.cancel}
      />
    </>
  );
}
