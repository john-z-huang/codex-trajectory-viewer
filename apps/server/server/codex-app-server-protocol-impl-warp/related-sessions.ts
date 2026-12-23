import type { ThreadTurnsListTurn } from "@codex-trajectory/codex-app-server-protocol/v2";
import type { Queries } from "./client.js";
import {
  queryEach,
  sessionKey,
  summary,
  unavailable,
  type Summary,
} from "./discovery.js";

function referencedAgents(turns: ThreadTurnsListTurn[], parent: Summary) {
  const ids = new Set<string>();
  for (const turn of turns) {
    for (const item of turn.items) {
      if (item.type === "subAgentActivity") ids.add(item.agentThreadId);
      if (
        item.type !== "collabAgentToolCall" ||
        item.senderThreadId !== parent.threadId
      )
        continue;
      for (const id of item.receiverThreadIds) ids.add(id);
      for (const id of Object.keys(item.agentsStates)) ids.add(id);
    }
  }
  return [...ids].filter(
    (id) => id && id !== parent.threadId && id !== parent.parentThreadId,
  );
}

async function agentSummary(
  client: Queries,
  threadId: string,
  listed?: Summary,
) {
  if (listed?.parentThreadId) return listed;
  const response = await client
    .request("thread/read", { threadId, includeTurns: false })
    .catch(unavailable);
  if (response?.thread?.id !== threadId) return;
  return summary(response.thread, listed?.archived ?? null);
}

// 空预览且没有派生索引的代理可能仅能通过已读轮次找到。协作对象不一定是子线程。
export async function relatedSessions(
  client: Queries,
  index: Map<string, Summary>,
  {
    parent,
    turns,
    signal,
  }: {
    parent: Summary;
    turns: ThreadTurnsListTurn[];
    signal: AbortSignal;
  },
) {
  const ids = referencedAgents(turns, parent);
  const found = new Map<string, Summary>();
  let incomplete = parent.relationsIncomplete ?? false;
  await queryEach(ids, async (threadId) => {
    signal.throwIfAborted();
    const row = await agentSummary(
      client,
      threadId,
      index.get(sessionKey(threadId)),
    );
    if (!row) incomplete = true;
    if (row?.parentThreadId === parent.threadId && !row.agent?.conflict)
      found.set(threadId, row);
  });
  signal.throwIfAborted();
  const rows = ids.flatMap((id) => found.get(id) ?? []);
  for (const row of rows) index.set(row.id, row);
  return { relatedSessions: rows, relationsIncomplete: incomplete };
}
