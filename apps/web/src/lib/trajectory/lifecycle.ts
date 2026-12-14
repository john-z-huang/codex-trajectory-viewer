import type { EvidenceEvent, Lifecycle } from "./types.ts";
const labels = new Map([
  ["completed", "已完成"],
  ["complete", "已完成"],
  ["failed", "失败"],
  ["error", "失败"],
  ["interrupted", "已中断"],
  ["aborted", "已中断"],
  ["inprogress", "进行中"],
  ["in_progress", "进行中"],
  ["running", "进行中"],
  ["succeeded", "成功"],
  ["success", "成功"],
  ["cancelled", "已取消"],
  ["canceled", "已取消"],
  ["declined", "已拒绝"],
]);
export function distinct<T>(values: (T | null | undefined)[]) {
  return [...new Set(values.filter((value): value is T => value != null))];
}
export function consistent<T>(
  values: (T | null | undefined)[],
  label: string,
  warnings: string[],
): T | null {
  const options = distinct(values);
  if (options.length > 1) {
    warnings.push(`${label}冲突，请核对来源记录。`);
    return null;
  }
  return options[0] ?? null;
}
function inferredStatus(event: EvidenceEvent) {
  if (
    event.boundary === "interrupt" ||
    event.facts.delegation?.kind === "interrupted"
  )
    return "已中断";
  if (event.boundary === "end" || event.facts.delegation?.kind === "completed")
    return "已完成";
  return undefined;
}
function exitStatus(code: number) {
  return code === 0 ? "成功" : "失败";
}
function statuses(event: EvidenceEvent) {
  const { status, exitCode, error, success } = event.facts;
  const values: string[] = [];
  if (status) values.push(labels.get(status.toLowerCase()) ?? status);
  if (error || success === false) values.push("失败");
  if (success === true) values.push("成功");
  if (exitCode != null) values.push(exitStatus(exitCode));
  const inferred = inferredStatus(event);
  if (inferred && (!values.length || inferred === "已中断"))
    values.push(inferred);
  return values;
}
function statusOf(events: EvidenceEvent[], warnings: string[]) {
  const values = distinct(events.flatMap(statuses));
  const terminal = values.filter((status) => status !== "进行中");
  if (!terminal.length) {
    const stopped = events.some(
      (event) =>
        event.phase === "end" ||
        event.phase === "complete" ||
        event.facts.endedAt,
    );
    return stopped ? "状态未记录" : (values[0] ?? "状态未记录");
  }
  const results = terminal.filter((status) => status !== "已完成");
  if (
    results.length > 1 ||
    (terminal.includes("已完成") && results.some((value) => value !== "成功"))
  ) {
    warnings.push("状态冲突，请核对来源记录。");
    return "状态冲突";
  }
  return results[0] ?? "已完成";
}
function times(events: EvidenceEvent[], start: boolean) {
  const values = events.map((event) =>
    start ? event.facts.startedAt : event.facts.endedAt,
  );
  if (values.some(Boolean)) return values;
  const boundary = events.filter((event) => event.boundary);
  if (boundary.length)
    return boundary
      .filter((event) =>
        start
          ? event.boundary === "start"
          : ["end", "interrupt"].includes(event.boundary!),
      )
      .map((event) => event.timestamp);
  const phases = start ? ["begin", "start", "request"] : ["end", "complete"];
  for (const phase of phases) {
    const timestamps = events
      .filter((event) => event.phase === phase)
      .map((event) => event.timestamp);
    if (timestamps.some(Boolean)) return timestamps;
  }
  return [];
}
export function lifecycle(events: EvidenceEvent[]): Lifecycle {
  const warnings: string[] = [];
  const startedAt = consistent(times(events, true), "开始时间", warnings);
  const endedAt = consistent(times(events, false), "结束时间", warnings);
  const measured = events.map((event) => event.facts.durationMs);
  const elapsed =
    startedAt && endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : null;
  if (elapsed !== null && elapsed < 0)
    warnings.push("时间冲突，结束早于开始。");
  const derived = elapsed !== null && elapsed >= 0 ? elapsed : null;
  if (
    derived !== null &&
    measured.some((value) => value != null && Math.abs(value - derived) > 1)
  )
    warnings.push("记录耗时与起止时间不一致。");
  const durationMs = measured.some((v) => v != null)
    ? consistent(measured, "耗时", warnings)
    : derived;
  return {
    startedAt,
    endedAt,
    durationMs,
    status: statusOf(events, warnings),
    warnings,
  };
}
