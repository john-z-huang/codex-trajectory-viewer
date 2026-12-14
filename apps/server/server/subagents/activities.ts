import {
  isJsonRecord,
  type JsonRecord,
  type SubagentActivity,
} from "../types.js";
import { asText } from "./identity.js";

function activityDetail(line: string): JsonRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isJsonRecord(parsed) || parsed.type !== "event_msg") return null;
  const payload = isJsonRecord(parsed.payload) ? parsed.payload : {};
  const detail =
    payload.type === "sub_agent_activity"
      ? payload
      : (payload.sub_agent_activity ?? payload.subagent_activity);
  return isJsonRecord(detail) ? detail : null;
}

export function subagentActivityFromRollout(
  contents: string,
): SubagentActivity[] {
  const activities = new Map<string, SubagentActivity>();
  for (const line of contents.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const detail = activityDetail(line);
    if (
      !detail ||
      typeof detail.agent_thread_id !== "string" ||
      !detail.agent_thread_id
    )
      continue;
    const threadId = detail.agent_thread_id;
    const previous = activities.get(threadId);
    activities.set(threadId, mergeActivity(detail, previous, threadId));
  }
  return [...activities.values()];
}

function mergeActivity(
  detail: JsonRecord,
  previous: SubagentActivity | undefined,
  threadId: string,
): SubagentActivity {
  return {
    threadId,
    agentPath: asText(detail.agent_path) ?? previous?.agentPath ?? null,
    status:
      typeof detail.kind === "string"
        ? detail.kind
        : (previous?.status ?? null),
  };
}
