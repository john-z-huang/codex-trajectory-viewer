import type { SubagentActivity } from "../../types/timeline.ts";

function ActivityContext({ activity }: { activity: SubagentActivity }) {
  return (
    <>
      <p className="subagent-activity-thread-line">
        <span>子代理线程</span>
        <code className="subagent-activity-thread">
          {activity.agentThreadId ?? "未记录"}
        </code>
      </p>
      {(activity.model || activity.reasoningEffort) && (
        <div className="subagent-activity-context">
          {activity.model && (
            <span>
              模型{" "}
              <strong className="subagent-activity-model">
                {activity.model}
              </strong>
            </span>
          )}
          {activity.reasoningEffort && (
            <span>
              推理强度{" "}
              <strong className="subagent-activity-effort">
                {activity.reasoningEffort}
              </strong>
            </span>
          )}
        </div>
      )}
      {activity.id && (
        <p className="subagent-activity-record">
          活动记录 <code className="subagent-activity-id">{activity.id}</code>
        </p>
      )}
    </>
  );
}

/** 将生命周期事件作为活动正文展示，辅助身份信息不再使用配置字段表。 */
export function SubagentActivityContent({
  activity,
}: {
  activity: SubagentActivity;
}) {
  return (
    <div
      className="subagent-activity"
      data-activity-kind={activity.kind ?? "unknown"}
      role="group"
      aria-label="子代理活动"
    >
      <div className="subagent-activity-heading">
        <span className="subagent-activity-marker" aria-hidden="true" />
        <strong className="subagent-activity-label">{activity.label}</strong>
        <code className="subagent-activity-path">
          {activity.agentPath ?? "未记录代理路径"}
        </code>
      </div>
      <ActivityContext activity={activity} />
    </div>
  );
}
