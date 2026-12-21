import type {
  Activity,
  HistoryPage,
  HistoryTurn,
  SessionListItem,
} from "../types/api.ts";
import { groupItems } from "./activity-groups.ts";
import { AgentActivityKind } from "./agent-activity.ts";
import { withTimes } from "./history.ts";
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

function interactionTime(
  { item, turn, parentThreadId }: TurnSource,
  peer: string,
) {
  if (
    parentThreadId === peer ||
    item?.type !== "subAgentActivity" ||
    item.kind !== AgentActivityKind.Interacted ||
    item.agentThreadId !== peer
  )
    return;
  return activityInterval(turn, item);
}

export function activityInterval(turn: HistoryTurn, item: Activity) {
  const { startedAtMs: start, completedAtMs: end } = withTimes(turn, item);
  if (
    start != null &&
    end != null &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start <= end
  )
    return { start, end };
}

function origin(source: TurnSource, peer: string) {
  const { threadId, turn, item } = source;
  const groups = groupItems(turn.items).filter((group) =>
    source.groupId
      ? group.id === source.groupId
      : group.items.some((i) => referencesThread(i, peer)),
  );
  const group = groups.length === 1 ? groups[0] : undefined;
  // 组首可能指向其他代理。保留原组用于返回，只用同一代理的条目跨线程匹配。
  const from: NonNullable<RelatedTurnDestination["source"]> = {
    threadId,
    turnId: turn.id,
    groupId: source.groupId ?? group?.id,
    itemId: item?.id,
  };
  if (group && group.items.length > 1)
    from.relatedItemIds = group.items
      .filter((i) => referencesThread(i, peer))
      .map((i) => i.id);
  const interaction = interactionTime(source, peer);
  if (interaction) from.interaction = interaction;
  return from;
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
