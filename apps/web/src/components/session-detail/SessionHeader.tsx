import { formatDate } from "../../lib/formatters.ts";
import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import type { SessionDetailProps } from "./detail-model.ts";
function displayDate(value: unknown) {
  const formatted = formatDate(value);
  return typeof formatted === "string" || typeof formatted === "number"
    ? formatted
    : "时间未知";
}
export function SessionHeader({
  detail,
  rollout,
  timeline,
}: Pick<SessionDetailProps, "detail" | "rollout" | "timeline">) {
  return (
    <div className="session-header">
      <div>
        <div className="eyebrow">
          {detail.archived ? "归档会话" : "活动会话"}
          <span>·</span>
          {detail.filename}
        </div>
        <h1>{sessionDisplayTitle(detail, "未命名会话")}</h1>
        <p>
          {detail.cwd || "工作目录未知"}
          {detail.model ? ` · ${detail.model}` : ""}
          {detail.tokens_used != null
            ? ` · ${detail.tokens_used} tokens`
            : ""}{" "}
          <span>·</span> {displayDate(detail.updatedAt ?? detail.timestamp)}
          {detail.source ? ` · ${detail.source}` : ""}
        </p>
      </div>
      <div className="event-count">
        <strong>{rollout?.totalLines ?? timeline.length}</strong>
        <small>条记录</small>
      </div>
    </div>
  );
}
export function AgentContext({ detail }: Pick<SessionDetailProps, "detail">) {
  if (!detail.agent) return null;
  return (
    <div className="agent-context">
      <span>子代理执行记录</span>
      <strong>{sessionDisplayTitle(detail, detail.sessionId)}</strong>
      {detail.agent.nickname && detail.agent.agentPath && (
        <small>{detail.agent.nickname}</small>
      )}
      {detail.agent.role && <small>角色：{detail.agent.role}</small>}
    </div>
  );
}
