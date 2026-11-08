import { agentStatusLabel } from "../../lib/formatters.ts";
import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { SessionDetailProps } from "./detail-model.ts";
type Child = NonNullable<SessionMetadataDto["subagents"]>[number];
function SubagentCard({
  child,
  onOpenSession,
}: {
  child: Child;
  onOpenSession?: SessionDetailProps["onOpenSession"];
}) {
  const label = sessionDisplayTitle(child, child.threadId);
  return (
    <article
      className={`subagent-card ${child.available ? "" : "unavailable"}`}
    >
      <div className="subagent-copy">
        <strong>{label}</strong>
        <small>
          {child.agent?.role ? `角色：${child.agent.role} · ` : ""}
          {agentStatusLabel(child.activityStatus)}
          {"archived" in child && child.archived ? " · 已归档" : ""}
        </small>
        {child.reason && <p>{child.reason}</p>}
      </div>
      {child.available && child.id ? (
        <button
          type="button"
          onClick={() => onOpenSession?.(child.id)}
          aria-label={`打开子代理轨迹：${label}`}
        >
          查看完整轨迹
        </button>
      ) : (
        <span className="subagent-unavailable">记录不可用</span>
      )}
    </article>
  );
}
export function SubagentList({
  detail,
  onOpenSession,
}: Pick<SessionDetailProps, "detail" | "onOpenSession">) {
  if (!detail.subagents?.length) return null;
  return (
    <section className="subagent-section" aria-label="子代理执行记录">
      <div className="timeline-label">
        <h2>子代理执行记录</h2>
        <span>{detail.subagents.length} 个关联子代理</span>
      </div>
      <div className="subagent-list">
        {detail.subagents.map((child) => (
          <SubagentCard
            key={child.threadId}
            child={child}
            onOpenSession={onOpenSession}
          />
        ))}
      </div>
    </section>
  );
}
