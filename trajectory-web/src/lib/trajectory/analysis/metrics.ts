import type { Agent } from "../aggregate/agent-graph.ts";
import { clip, concurrency, sumMs, union, type Interval } from "./intervals.ts";
import { extent, forRootTurn, inRange, type Segment } from "./segments.ts";
import { tokenUsage, type TokenIndex } from "./token-usage.ts";

export interface Scope {
  items: Segment[];
  // 单代理范围内，委派活动按记录来源计次，执行区间按目标线程归属。
  execution?: Segment[];
  agents: Agent[];
  range?: Interval;
  tokens: TokenIndex;
  missing: ReadonlySet<string>;
}
function statusCounts(items: Segment[]) {
  const counts = {
    completed: 0,
    failed: 0,
    interrupted: 0,
    running: 0,
    unknown: 0,
  };
  for (const { status } of items) {
    if (["已完成", "成功"].includes(status)) counts.completed++;
    else if (["失败", "已拒绝"].includes(status)) counts.failed++;
    else if (["已中断", "已取消"].includes(status)) counts.interrupted++;
    else if (status === "进行中") counts.running++;
    else counts.unknown++;
  }
  return counts;
}
function add<T>(groups: Map<string, T[]>, key: string, item: T) {
  const list = groups.get(key);
  if (list) list.push(item);
  else groups.set(key, [item]);
}
function measure(items: Segment[], range?: Interval) {
  const byThread = new Map<string, Interval[]>();
  const spans: Interval[] = [];
  for (const item of items) {
    const interval = item.span && clip(item.span, range);
    if (!interval) continue;
    spans.push(interval);
    add(byThread, item.agent.threadId, interval);
  }
  const merged = [...byThread.values()].flatMap(union);
  return {
    samples: spans.length,
    missing: items.length - spans.length,
    sum: spans.length ? sumMs(spans) : null,
    wall: spans.length ? sumMs(union(spans)) : null,
    threads: spans.length ? sumMs(merged) : null,
    peak: spans.length ? concurrency(byThread) : null,
  };
}
function agentsOf(scope: Scope) {
  const { agents, missing } = scope;
  return {
    total: agents.length,
    root: agents.filter((a) => !a.depth).length,
    children: agents.filter((a) => a.depth && !a.guardian).length,
    guardians: agents.filter((a) => a.depth && a.guardian).length,
    missing: agents.filter((a) => missing.has(a.threadId)).length,
  };
}
function isRun(item: Segment) {
  return !!item.target && item.row.activity?.events[0].phase === "begin";
}
function executable(item: Segment) {
  return !item.uncertain && (!item.row.activity || isRun(item));
}
function samples({ items, execution: assigned }: Scope) {
  const confirmed = items.filter((item) => !item.uncertain);
  const turns = confirmed.filter((item) => !item.row.activity);
  const runs = confirmed.filter(isRun);
  const execution = assigned ?? [...turns, ...runs];
  const tools = confirmed.filter((item) => item.tool);
  return {
    turns,
    runs,
    execution,
    tools,
    waits: tools.filter((i) => i.wait),
    children: execution.filter((i) => i.agent.depth > 0),
  };
}
export function metrics(scope: Scope) {
  const { items, range } = scope;
  const refs = samples(scope);
  const { turns, runs, execution, tools, waits, children } = refs;
  // wait 的请求/返回可界定显式阻塞，但工具自身的执行结束须另有证据。
  const timedTools = tools.filter((i) => i.row.activity?.executionEnded);
  const toolTime = measure(timedTools, range);
  toolTime.missing = tools.length - toolTime.samples;
  return {
    refs,
    agents: agentsOf(scope),
    observed: extent(items, range),
    turns: statusCounts(turns),
    runs: statusCounts(runs),
    toolTime,
    execution: measure(execution, range),
    waits: measure(waits, range),
    parallel: measure(children, range),
    tokens: tokenUsage(
      scope.tokens,
      items.map((s) => s.row),
    ),
    conflicts: items.filter((i) => i.conflict || i.uncertain).length,
    untimed: items.filter((i) => !i.points.length).length,
  };
}
export type Metrics = ReturnType<typeof metrics>;

export type Dimension = "agent" | "turn" | "model" | "effort" | "tool";
function groupKey(item: Segment, by: Dimension) {
  if (by === "agent") return item.row.agent.threadId;
  if (by === "turn") return item.groupId;
  if (by === "tool") return item.tool;
  return item[by] ?? "未标明";
}
export function selectAgent(scope: Scope, id: string): Scope {
  return {
    ...scope,
    agents: scope.agents.filter((a) => a.threadId === id),
    items: scope.items.filter((i) => i.row.agent.threadId === id),
    execution: (scope.execution ?? scope.items).filter(
      (i) => i.agent.threadId === id && executable(i),
    ),
  };
}
function partition(scope: Scope, by: Dimension, assigned?: Segment[]) {
  const groups = new Map<string, Segment[]>();
  for (const original of assigned ?? scope.items) {
    const item = by === "turn" ? forRootTurn(original) : original;
    if (item !== original && scope.range && !inRange(item, scope.range))
      continue;
    const key =
      by === "agent" && assigned ? item.agent.threadId : groupKey(item, by);
    if (key) add(groups, key, item);
  }
  return groups;
}
export function breakdown(scope: Scope, by: Dimension) {
  const groups = partition(scope, by);
  if (by === "agent") {
    const executions = partition(
      scope,
      by,
      scope.execution ?? scope.items.filter(executable),
    );
    return scope.agents.map((agent) => {
      const key = agent.threadId;
      return {
        key,
        scope: {
          ...scope,
          agents: [agent],
          items: groups.get(key) ?? [],
          execution: executions.get(key) ?? [],
        },
      };
    });
  }
  const assigned = scope.execution && partition(scope, by, scope.execution);
  const keys = new Set([...groups.keys(), ...(assigned?.keys() ?? [])]);
  return [...keys].map((key) => {
    const items = groups.get(key) ?? [];
    const execution = assigned ? (assigned.get(key) ?? []) : undefined;
    const agents = scope.execution
      ? scope.agents
      : [...new Set(items.flatMap((i) => [i.row.agent, i.agent]))];
    return { key, scope: { ...scope, items, agents, execution } };
  });
}
