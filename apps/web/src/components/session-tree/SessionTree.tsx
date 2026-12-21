import type {
  HistoryTurn,
  SessionListItem,
  Activity,
} from "../../types/api.ts";
import {
  label,
  duration,
  timing,
  text,
  pretty,
  withTimes,
} from "../../lib/history.ts";
import type { OpenSession } from "../../types/session.ts";

function summary(i: Activity) {
  const body =
    text(i.text) ||
    text(i.command) ||
    text(i.tool) ||
    text(i.prompt) ||
    text(i.agentPath) ||
    text(i.query) ||
    (Array.isArray(i.changes)
      ? i.changes.map((c) => text(c?.path)).join(", ")
      : "");
  if (body) return body;
  if (Array.isArray(i.content))
    return i.content.map((p) => text(p?.text) || text(p)).join(" ");
  return i.id;
}
function related(i: Activity) {
  const ids = [
    i.senderThreadId,
    i.agentThreadId,
    ...(Array.isArray(i.receiverThreadIds) ? i.receiverThreadIds : []),
  ];
  return [...new Set(ids.map(text).filter(Boolean))];
}
interface Props {
  turn: HistoryTurn;
  sessions: readonly SessionListItem[];
  threadId: string;
  open: OpenSession;
  jump: (item: Activity) => void;
}
export function SessionTree({ turn, sessions, threadId, open, jump }: Props) {
  return (
    <div className="history-tree">
      <Stats turn={turn} />
      {turn.items.map((item) => (
        <div
          className="history-node"
          tabIndex={-1}
          data-key={JSON.stringify([turn.id, item.id])}
          key={item.id}
        >
          <button className="history-link" onClick={() => jump(item)}>
            <b>{label(item)}</b>
            <span>{summary(item)}</span>
            <small>
              {text(item.status) || text(item.kind)}{" "}
              {duration(withTimes(turn, item)) != null
                ? duration(withTimes(turn, item)) + " ms"
                : ""}{" "}
              ↗
            </small>
          </button>
          {related(item)
            .filter((id) => id !== threadId)
            .map((id) => {
              const target = sessions.find((s) => s.threadId === id);
              return target && !target.agent?.conflict ? (
                <button key={id} onClick={() => open(target.id)}>
                  查看关联会话 · {target.title}
                </button>
              ) : (
                <small key={id}>无法定位 {id}</small>
              );
            })}
          {item.type === "collabAgentToolCall" && (
            <pre>{pretty(item.agentsStates)}</pre>
          )}
        </div>
      ))}
    </div>
  );
}

function Stats({ turn }: { turn: HistoryTurn }) {
  const metrics = timing(turn.items.map((item) => withTimes(turn, item)));
  return (
    <div className="history-stats">
      <span>工具 {metrics.count} 次</span>
      <span>
        工具累计 {metrics.total === null ? "未知" : metrics.total + " ms"}
        {metrics.known < metrics.count ? "（部分记录）" : ""}
      </span>
      <span>
        并行时长 {metrics.parallel === null ? "未知" : metrics.parallel + " ms"}
      </span>

      {metrics.busy !== null && <span>工具占用 {metrics.busy} ms</span>}
      {metrics.peak !== null && <span>并发峰值 {metrics.peak}</span>}
      {metrics.ranges.length > 0 && (
        <details>
          <summary>已知并行区间</summary>
          {metrics.ranges.map((r) => (
            <p key={r.start}>
              {new Date(r.start).toISOString()} —{" "}
              {new Date(r.end).toISOString()} · {r.end - r.start} ms
            </p>
          ))}
        </details>
      )}
      {turn.rootTurnId && <span>根轮次 {turn.rootTurnId}</span>}
    </div>
  );
}
