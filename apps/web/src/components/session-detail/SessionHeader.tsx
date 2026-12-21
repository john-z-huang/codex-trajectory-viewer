import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import { pretty } from "../../lib/history.ts";
import type { HistoryPage, SessionListItem } from "../../types/api.ts";
import type { OpenSession } from "../../types/session.ts";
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
function relationTitle(thread: HistoryPage["thread"], s: SessionListItem) {
  if (s.threadId === thread.forkedFromId) return "分支来源";
  return (s.threadId ?? s.sessionId) === thread.parentThreadId
    ? "父会话"
    : "子代理";
}
export function Relations({ detail, sessions, onOpenSession }: Props) {
  const { thread, summary, goal } = detail;
  const relatives = summary.agent?.conflict
    ? []
    : sessions.filter(
        (s) =>
          (s.threadId ?? s.sessionId) !== thread.id &&
          !s.agent?.conflict &&
          (s.threadId === thread.parentThreadId ||
            s.agent?.parentThreadId === thread.id ||
            s.threadId === thread.forkedFromId),
      );
  return (
    <>
      {" "}
      {summary.agent?.conflict && <p role="alert">父会话关联冲突，无法跳转</p>}
      <div className="history-relations">
        {relatives.map((s) => (
          <button key={s.id} onClick={() => onOpenSession(s.id)}>
            {relationTitle(thread, s)} · {sessionDisplayTitle(s)}
          </button>
        ))}
      </div>
      {goal && (
        <p>
          目标 · {goal.objective} {goal.status}
        </p>
      )}
      <details>
        <summary>线程信息{goal === undefined ? " · 目标不可用" : ""}</summary>
        <pre>{pretty({ thread, goal })}</pre>
      </details>
    </>
  );
}
