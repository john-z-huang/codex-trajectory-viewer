import { property } from "../json-fields.ts";
import type { ContentPart, SubagentActivity } from "../../types/timeline.ts";
import { ownValue, statusText } from "./fields.ts";

const ACTIVITY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  started: "已启动",
  interacted: "交互",
  interrupted: "已中断",
  completed: "已完成",
});

const SUMMARY_FIELDS = [
  ["agentThreadId", "子代理线程"],
  ["model", "模型"],
  ["reasoningEffort", "推理强度"],
  ["id", "活动 ID"],
] as const;

function activityValue(payload: unknown, key: string): string | null {
  return statusText(property(payload, key)) || null;
}

/** 纯文本语义摘要供复制、全文和长内容分页复用，不模拟用户或助手消息。 */
function activityBlocks(activity: SubagentActivity): ContentPart[] {
  const heading = [activity.label, activity.agentPath]
    .filter(Boolean)
    .join(" ");
  const details = SUMMARY_FIELDS.flatMap(([key, label]) =>
    activity[key] ? [`${label}：${activity[key]}`] : [],
  );
  return [{ kind: "plain", text: [heading, ...details].join("\n") }];
}

/** SubAgentActivityKind 表示生命周期事件，不代表执行成功或失败。 */
export function projectSubAgentActivity(payload: unknown): {
  activity: SubagentActivity;
  blocks: ContentPart[];
} {
  const kind = activityValue(payload, "kind");
  const activity: SubagentActivity = {
    kind,
    label: ownValue(ACTIVITY_LABELS, kind ?? "") ?? kind ?? "未知活动",
    id: activityValue(payload, "id"),
    agentThreadId: activityValue(payload, "agentThreadId"),
    agentPath: activityValue(payload, "agentPath"),
    model: activityValue(payload, "model"),
    reasoningEffort: activityValue(payload, "reasoningEffort"),
  };
  return { activity, blocks: activityBlocks(activity) };
}
