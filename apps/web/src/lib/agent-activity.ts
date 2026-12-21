// 与固定版本协议的 SubAgentActivityKind 在跨包类型测试中双向核对。
export enum AgentActivityKind {
  Started = "started",
  Interacted = "interacted",
  Interrupted = "interrupted",
  Completed = "completed",
}

const names: Record<AgentActivityKind, string> = {
  [AgentActivityKind.Started]: "启动",
  [AgentActivityKind.Interacted]: "交互",
  [AgentActivityKind.Interrupted]: "中断",
  [AgentActivityKind.Completed]: "完成",
};

export function agentActivityKindLabel(kind: unknown) {
  return typeof kind === "string" && Object.hasOwn(names, kind)
    ? names[kind as AgentActivityKind]
    : "未知类型";
}
