import type { Activity, HistoryTurn, SessionListItem } from "../types/api.ts";
import type { RelatedTurnDestination } from "../types/session.ts";

// 子代理有自己的轮次 ID。沿工作链传递首轮 ID，不能用消息内容或时间推断关系。
export function rootTurnId(turn: HistoryTurn) {
  return turn.rootTurnId || turn.id;
}

interface TurnSource {
  threadId: string;
  turn: HistoryTurn;
  item?: Activity;
}

function isChildActivity(
  target: SessionListItem,
  { threadId, item }: TurnSource,
) {
  if (!item) return false;
  const childId = target.threadId ?? target.sessionId;
  if (item.type === "subAgentActivity") return item.agentThreadId === childId;
  return (
    item.type === "collabAgentToolCall" &&
    item.senderThreadId === threadId &&
    Array.isArray(item.receiverThreadIds) &&
    item.receiverThreadIds.includes(childId) &&
    (item.tool === "spawnAgent" || !!target.agent)
  );
}

export function relatedTurnDestination(
  target: SessionListItem,
  source: TurnSource,
): RelatedTurnDestination | undefined {
  if (target.guardian || target.agent?.conflict) return;
  const parent = target.parentThreadId ?? target.agent?.parentThreadId;
  const child = parent
    ? parent === source.threadId
    : isChildActivity(target, source);
  if (child) return { rootTurnId: rootTurnId(source.turn) };
}
