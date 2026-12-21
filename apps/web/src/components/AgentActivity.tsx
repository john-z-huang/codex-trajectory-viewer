import { agentActivityKindLabel } from "../lib/agent-activity.ts";
import { text } from "../lib/history.ts";
import type { Activity } from "../types/api.ts";

export function AgentActivity({ item }: { item: Activity }) {
  const kind = text(item.kind);
  const model = text(item.model);
  const effort = text(item.reasoningEffort);
  return (
    <span className="agent-activity">
      <strong className="agent-kind">
        {agentActivityKindLabel(kind)}
        {kind && <code>{kind}</code>}
      </strong>
      <span>
        代理路径 <code>{text(item.agentPath) || "未知"}</code>
      </span>
      <span>
        关联线程 ID <code>{text(item.agentThreadId) || "未知"}</code>
      </span>
      {model && (
        <span>
          模型 <code>{model}</code>
        </span>
      )}
      {effort && (
        <span>
          推理强度 <code>{effort}</code>
        </span>
      )}
    </span>
  );
}
