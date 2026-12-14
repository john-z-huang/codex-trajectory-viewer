// CodexAdapterV2.terminalizeRunningCommandItems (T3 Code, MIT).
import type { EvidenceEvent, LogicalActivity } from "./types.ts";

export function commandActivity(activity: LogicalActivity) {
  return activity.events.some(
    ({ facts }) =>
      facts.type === "exec_command_begin" ||
      isCommandExecution(facts.itemType ?? facts.type),
  );
}

export function isCommandExecution(type?: string) {
  return type != null && /^command_?execution$/i.test(type);
}

// Only the projection changes. A terminal turn is not evidence of process
// termination, so no exit code, completion time or duration is synthesized.
export function terminalizeRunningCommandItems(
  activities: LogicalActivity[],
  status: string,
  boundaries: EvidenceEvent[],
) {
  if (!["已中断", "失败", "已取消"].includes(status)) return;
  const basis = boundaries.filter((e) => e.boundary !== "start");
  if (!basis.length) return;
  for (const item of activities) {
    if (item.executionEnded || !["进行中", "状态未记录"].includes(item.status))
      continue;
    if (!commandActivity(item)) continue;
    item.status = "轮次" + status + "，命令结束未记录";
    item.inference = { status: item.status, basis };
  }
}
