import type { RolloutIndex, LineSpan, Checkpoint } from "./model.js";
import type { SubagentActivity } from "../types.js";
import { subagentActivityFromRollout } from "../subagents.js";
import {
  ACTIVITY_OBJECT_LOGICAL_BYTES,
  CHECKPOINT_LOGICAL_BYTES,
  LINE_SPAN_LOGICAL_BYTES,
  MAX_CHECKPOINTS_PER_FILE,
  MAX_CACHED_LINE_SPANS,
  MAX_ACTIVITY_COUNT,
  MAX_ACTIVITY_LOGICAL_BYTES,
} from "./limits.js";

/**
 * 估算代理活动摘要占用的逻辑预算。
 */
export function activityLogicalBytes(activity: SubagentActivity): number {
  return (
    ACTIVITY_OBJECT_LOGICAL_BYTES +
    Buffer.byteLength(activity.threadId, "utf8") +
    Buffer.byteLength(activity.agentPath ?? "", "utf8") +
    Buffer.byteLength(activity.status ?? "", "utf8")
  );
}

/**
 * 选择目标行之前最近的稀疏索引检查点。
 */
export function nearestCheckpoint(
  index: RolloutIndex,
  lineNumber: number,
): Checkpoint {
  let low = 0;
  let high = index.checkpoints.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (index.checkpoints[mid]!.lineNumber <= lineNumber) low = mid + 1;
    else high = mid;
  }
  return (
    index.checkpoints[Math.max(0, low - 1)] ?? { lineNumber: 1, byteOffset: 0 }
  );
}

export function indexLogicalBytes(index: RolloutIndex): number {
  return (
    Buffer.byteLength(index.identity) +
    Buffer.byteLength(index.revision) +
    Buffer.byteLength(index.digest) +
    index.checkpoints.length * CHECKPOINT_LOGICAL_BYTES +
    index.spans.size * LINE_SPAN_LOGICAL_BYTES +
    index.activityBytes
  );
}

export function cacheLineSpan(
  index: RolloutIndex,
  line: number,
  span: LineSpan,
): void {
  if (index.spans.has(line)) index.spans.delete(line);
  index.spans.set(line, span);
  while (index.spans.size > MAX_CACHED_LINE_SPANS) {
    const oldest = index.spans.keys().next().value;
    if (oldest === undefined) break;
    index.spans.delete(oldest);
  }
  index.logicalBytes = indexLogicalBytes(index);
}

export function compactCheckpoints(index: RolloutIndex): void {
  while (index.checkpoints.length > MAX_CHECKPOINTS_PER_FILE) {
    index.stride *= 2;
    index.checkpoints = index.checkpoints.filter(
      (checkpoint) =>
        checkpoint.lineNumber === 1 ||
        (checkpoint.lineNumber - 1) % index.stride === 0,
    );
  }
}

function mergeActivity(
  activity: SubagentActivity,
  existing?: SubagentActivity,
): SubagentActivity {
  return {
    ...activity,
    agentPath: activity.agentPath ?? existing?.agentPath ?? null,
    status: activity.status ?? existing?.status ?? null,
  };
}

function retainActivity(index: RolloutIndex, activity: SubagentActivity): void {
  const existing = index.activities.get(activity.threadId);
  const merged = mergeActivity(activity, existing);
  const previousCost = existing ? activityLogicalBytes(existing) : 0;
  const nextBytes =
    index.activityBytes - previousCost + activityLogicalBytes(merged);
  if (
    (!existing && index.activities.size >= MAX_ACTIVITY_COUNT) ||
    nextBytes > MAX_ACTIVITY_LOGICAL_BYTES
  ) {
    if (existing) index.activities.delete(activity.threadId);
    index.activityBytes -= previousCost;
    index.summaryComplete = false;
    return;
  }
  index.activities.set(activity.threadId, merged);
  index.activityBytes = nextBytes;
}

export function addLineActivities(index: RolloutIndex, line: string): void {
  for (const activity of subagentActivityFromRollout(line))
    retainActivity(index, activity);
}
