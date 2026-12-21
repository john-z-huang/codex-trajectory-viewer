import type {
  Activity,
  HistoryPage,
  HistoryTurn,
  SessionListItem,
} from "../types/api.ts";
import { groupItems } from "./activity-groups.ts";
import type { RelatedTurnDestination } from "../types/session.ts";

// 子代理有自己的轮次 ID。沿工作链传递首轮 ID，不能用消息内容或时间推断关系。
export function rootTurnId(turn: HistoryTurn) {
  return turn.rootTurnId || turn.id;
}

export interface TurnSource {
  threadId: string;
  parentThreadId?: string | null;
  turn: HistoryTurn;
  groupId?: string;
  item?: Activity;
  previous?: RelatedTurnDestination;
  blocked?: boolean;
}

function blocksGroupLink(session: SessionListItem) {
  return session.guardian || session.agent?.conflict;
}

export function turnSource(
  detail: HistoryPage,
  turn: HistoryTurn,
  previous?: RelatedTurnDestination,
): TurnSource {
  const { thread, summary } = detail;
  return {
    threadId: thread.id,
    blocked: blocksGroupLink(summary),
    parentThreadId:
      thread.parentThreadId ??
      summary.parentThreadId ??
      summary.agent?.parentThreadId,
    turn,
    previous,
  };
}

export function referencesThread(item: Activity, id: string) {
  if (item.type === "subAgentActivity") return item.agentThreadId === id;
  return (
    item.type === "collabAgentToolCall" &&
    (item.senderThreadId === id ||
      (Array.isArray(item.receiverThreadIds) &&
        item.receiverThreadIds.includes(id)))
  );
}

function origin(source: TurnSource, peer: string) {
  const { threadId, turn, item } = source;
  let groupId = source.groupId;
  if (!groupId) {
    const groups = groupItems(turn.items).filter((group) =>
      group.items.some((i) => referencesThread(i, peer)),
    );
    if (groups.length === 1) groupId = groups[0].id;
  }
  return { threadId, turnId: turn.id, groupId, itemId: item?.id };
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

function isChild(target: SessionListItem, source: TurnSource) {
  const parent = target.parentThreadId ?? target.agent?.parentThreadId;
  return parent ? parent === source.threadId : isChildActivity(target, source);
}

export function returnDestination(
  peer: string,
  previous?: RelatedTurnDestination,
): RelatedTurnDestination | undefined {
  const from = previous?.source;
  if (
    !previous ||
    previous.returnTo ||
    !from?.groupId ||
    from.threadId !== peer
  )
    return;
  return {
    rootTurnId: previous.rootTurnId,
    returnTo: { turnId: from.turnId, groupId: from.groupId },
  };
}

export function relatedTurnDestination(
  target: SessionListItem,
  source: TurnSource,
): RelatedTurnDestination | undefined {
  if (source.blocked || blocksGroupLink(target)) return;
  const peer = target.threadId ?? target.sessionId;
  if (source.parentThreadId !== peer && !isChild(target, source)) return;
  const root = rootTurnId(source.turn);
  // 子线程回发的消息有自己的 ID。先保留来路，再由目标轮次核对本次点击。
  const back = returnDestination(peer, source.previous);
  if (back?.rootTurnId === root) {
    if (source.item) back.source = origin(source, peer);
    return back;
  }
  return {
    rootTurnId: root,
    source: origin(source, peer),
  };
}
