export function formatDate<T>(value: T): string | T {
  if (!value) return "时间未知";
  const date = new Date(value as string | number);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}
