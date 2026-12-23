import { useMemo } from "react";
import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import { sessionLinks } from "../../lib/session-parent-relations.ts";
import {
  relatedTurnDestination,
  returnDestination,
  turnSource,
} from "../../lib/related-turns.ts";
import { LocalStatus } from "./LocalHistory.tsx";
import { SessionInfo } from "./SessionInfo.tsx";
import { absent } from "./ProtocolFields.tsx";
import type {
  HistoryPage,
  HistoryTurn,
  SessionListItem,
} from "../../types/api.ts";
import type {
  OpenSession,
  RelatedTurnDestination,
} from "../../types/session.ts";
interface Props {
  detail: HistoryPage;
  sessions: readonly SessionListItem[];
  onOpenSession: OpenSession;
}
export function SessionHeader({ detail, sessions }: Props) {
  const { thread, turns, summary } = detail;
  return (
    <div className="session-header">
      <div>
        <div className="eyebrow">
          {summary.archived ? "归档会话" : "本地会话"} · {thread.historyMode}
        </div>
        <h1>
          {sessionDisplayTitle(
            sessions.find((s) => s.id === summary.id) ?? summary,
          )}
        </h1>
        {summary.agent && (
          <div className="agent-context">
            {[
              summary.agent.agentPath,
              summary.agent.nickname,
              summary.agent.role,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
        <p>
          {summary.cwd || "项目未知"} · {String(summary.model || "模型未知")} ·{" "}
          {thread.id}
        </p>
      </div>
      <div className="event-count">
        <strong>{turns.length}</strong>
        <small>已读轮次</small>
      </div>
    </div>
  );
}
type RelationsProps = Props & {
  sourceTurn?: HistoryTurn;
  groupId?: string;
  linkedTurn?: RelatedTurnDestination;
};

function openRelation(props: RelationsProps, session: SessionListItem) {
  const { detail, sourceTurn, onOpenSession, linkedTurn, groupId } = props;
  const destination = sourceTurn
    ? relatedTurnDestination(session, {
        ...turnSource(detail, sourceTurn, linkedTurn),
        groupId,
      })
    : returnDestination(session.threadId ?? session.sessionId, linkedTurn);
  onOpenSession(session.id, destination);
}

export function Relations(props: RelationsProps) {
  const { detail, sessions } = props;
  const { thread } = detail;
  const noLinks =
    thread.parentThreadId || thread.forkedFromId ? "关联线程不可用" : absent;
  const { links, warning } = useMemo(
    () => sessionLinks(sessions, detail),
    [sessions, detail],
  );
  return (
    <>
      {warning && <p role="alert">{warning}，无法跳转</p>}
      {links.length > 0 && (
        <nav aria-label="关联会话" className="history-relations">
          {links.map(({ session, label }) => (
            <button
              key={session.id}
              title={session.threadId ?? session.sessionId}
              onClick={() => openRelation(props, session)}
            >
              {label} · {sessionDisplayTitle(session)}
              {session.guardian && (
                <small>
                  {" "}
                  · {(session.threadId ?? session.sessionId).slice(-8)}
                </small>
              )}
            </button>
          ))}
        </nav>
      )}
      {detail.relationsIncomplete && (
        <p role="status">部分关联会话查询失败或不可用</p>
      )}
      {!links.length && !warning && !detail.relationsIncomplete && (
        <p>关联会话 · {detail.nextCursor ? "尚未加载全部轮次" : noLinks}</p>
      )}
      <SessionInfo detail={detail} />
      <LocalStatus history={detail.localHistory} />
    </>
  );
}
