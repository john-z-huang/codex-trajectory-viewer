import type { Thread } from "@codex-trajectory/codex-app-server-protocol/v2";

function subAgentSource(thread: Thread) {
  const source = thread.source;
  return typeof source === "object" && "subAgent" in source
    ? source.subAgent
    : null;
}

export function classify(thread: Thread) {
  const sub = subAgentSource(thread);
  const info = typeof sub === "object" ? sub : null;
  const spawn = info && "thread_spawn" in info ? info.thread_spawn : null;
  const other = info && "other" in info ? info.other : null;
  const guardian =
    thread.threadSource === "guardian_review" || other === "guardian";
  const parentThreadId =
    thread.parentThreadId ?? spawn?.parent_thread_id ?? null;
  return { sub, spawn, guardian, parentThreadId };
}

// 祖先查询可能先返回孙线程。收齐各页后只沿明确的直接父级展开，避免接收无关项目。
export function descendants(rootId: string, candidates: Thread[]) {
  const byParent = new Map<string, Thread[]>();
  for (const thread of candidates) {
    const { parentThreadId, spawn } = classify(thread);
    if (!parentThreadId || (spawn && spawn.parent_thread_id !== parentThreadId))
      continue;
    const siblings = byParent.get(parentThreadId) ?? [];
    siblings.push(thread);
    byParent.set(parentThreadId, siblings);
  }
  const found: Thread[] = [];
  const visited = new Set([rootId]);
  for (const parentId of visited) {
    for (const child of byParent.get(parentId) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      found.push(child);
    }
  }
  return found;
}
