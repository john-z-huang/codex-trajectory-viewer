/**
 * 按宿主本地时区计算日期目录。
 */
export function localDate(date: Date): string {
  return `${date.getFullYear().toString().padStart(4, "0")}-${(date.getMonth() + 1).toString().padStart(2, "0")}-${date.getDate().toString().padStart(2, "0")}`;
}

/**
 * 生成带本地日期边界的日志时间。
 */
export function localTimestamp(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  const wallClock = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .replace(/Z$/, "");
  return `${wallClock}${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
}

/**
 * 计算保留天数的本地日历截止点。
 */
export function calendarCutoff(date: Date, retentionDays: number): string {
  const cutoff = new Date(date.getTime());
  cutoff.setHours(12, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - Math.max(0, Math.trunc(retentionDays) - 1));
  return localDate(cutoff);
}
