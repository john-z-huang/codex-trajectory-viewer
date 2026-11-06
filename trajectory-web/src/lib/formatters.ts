export function formatDate<T>(value: T): string | T {
  if (!value) return "时间未知";
  const date = new Date(value as string | number);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function agentStatusLabel(status: unknown): string {
  return ({ started: "已启动", interacted: "执行中", interrupted: "已中断", completed: "已完成" } as Record<string, string>)[status as string] ?? "状态未知";
}
