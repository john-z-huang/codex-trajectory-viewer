import type { EvidenceEvent, TurnGroup } from "./types.ts";
import { alignUserMessages } from "./user-messages.ts";

function groupFor(
  event: EvidenceEvent,
  title: string,
  isTurn = false,
): TurnGroup {
  const { sessionId, threadId, turnId } = event;
  return {
    id: JSON.stringify([
      sessionId,
      threadId,
      isTurn ? "turn" : "context",
      isTurn && turnId ? turnId : event.id,
    ]),
    title,
    isTurn,
    threadId,
    turnId,
    events: [],
  };
}
function newTurn(state: TurnState, event: EvidenceEvent): TurnGroup {
  const title = `第 ${state.turns.length + 1} 轮`;
  const group = groupFor(
    event,
    event.turnId ? title : title + "（按记录边界划分）",
    true,
  );
  state.turns.push(group);
  if (event.turnId) state.byTurn.set(event.turnId, group);
  return group;
}
interface TurnState {
  turns: TurnGroup[];
  byTurn: Map<string, TurnGroup>;
  current?: TurnGroup;
  ended: Set<TurnGroup>;
  users: Set<TurnGroup>;
  lastUser?: EvidenceEvent;
}
function explicitTurn(state: TurnState, event: EvidenceEvent) {
  const existing = state.byTurn.get(event.turnId!);
  if (existing) return existing;
  const current = state.current;
  if (
    current &&
    !current.turnId &&
    !event.routedCommand &&
    !state.ended.has(current) &&
    event.boundary !== "start"
  ) {
    current.turnId = event.turnId;
    current.title = current.title.split("（")[0];
    current.id = groupFor(event, current.title, true).id;
    for (const previous of current.events) previous.turnId = event.turnId;
    state.byTurn.set(event.turnId!, current);
    return current;
  }
  return newTurn(state, event);
}
function chooseGroup(state: TurnState, event: EvidenceEvent) {
  if (event.turnId) return explicitTurn(state, event);
  if (event.facts.type === "turn_context" || event.entry.kind === "metadata")
    return;
  if (event.boundary === "start") return newTurn(state, event);
  const current = state.current;
  if (!current || state.ended.has(current))
    return event.kind === "user" ? newTurn(state, event) : undefined;
  if (event.kind !== "user" || !state.users.has(current)) return current;
  return userGroup(state, event, current);
}
function userGroup(state: TurnState, event: EvidenceEvent, current: TurnGroup) {
  // 只用于识别连续的用户投影是否另起一轮，消息本身仍须有 ID 才能合并。
  const last = state.lastUser;
  if (last?.facts.itemId && last.facts.itemId === event.facts.itemId)
    return current;
  if (
    last &&
    last.facts.type !== event.facts.type &&
    last.entry.text === event.entry.text
  )
    return current;
  return newTurn(state, event);
}
function attach(state: TurnState, group: TurnGroup, event: EvidenceEvent) {
  event.turnId ??= group.turnId;
  group.events.push(event);
  // A background notification cannot change the owner of the next prompt.
  if (event.routedCommand) return;
  if (event.boundary === "end" || event.boundary === "interrupt")
    state.ended.add(group);
  if (event.kind === "user") {
    state.users.add(group);
    state.lastUser = event;
  } else if (group !== state.current || event.kind !== "context")
    state.lastUser = undefined;
  if (!state.ended.has(group) || group === state.current) state.current = group;
}
function unbound(events: EvidenceEvent[], title: string) {
  return events.length
    ? [{ ...groupFor(events[0], title), events, turnId: null }]
    : [];
}
function invalid(
  event: EvidenceEvent,
  threadId: string | undefined,
  warnings: string[],
) {
  if (
    !event.facts.identityConflict &&
    (!threadId || threadId === event.threadId)
  )
    return false;
  warnings.push(
    `${event.source} #${event.locator.position} 的线程或活动标识冲突，保留为未关联记录。`,
  );
  return true;
}

function activeTurnId({ current, ended }: TurnState) {
  if (current && !ended.has(current)) return current.turnId;
}

function attachJsonl(
  state: TurnState,
  input: {
    jsonl: EvidenceEvent[];
    threadId?: string;
    context: EvidenceEvent[];
  },
  warnings: string[],
) {
  let previous = 0;
  let nextBlock = 0;
  for (const [index, event] of input.jsonl.entries()) {
    if (event.locator.position !== previous + 1) state.current = undefined;
    previous = event.locator.position;
    if (index === nextBlock)
      nextBlock = alignUserMessages(input.jsonl, index, activeTurnId(state));
    const group = invalid(event, input.threadId, warnings)
      ? undefined
      : chooseGroup(state, event);
    if (group) attach(state, group, event);
    else {
      if (
        event.facts.type === "turn_context" ||
        (input.threadId && event.threadId !== input.threadId)
      )
        state.current = undefined;
      input.context.push(event);
    }
  }
}
/** 缺页会截断隐式归属。仅明确的轮次 ID 可以跨缺口或跨来源补全。 */
export function groupEvents(
  input: { jsonl: EvidenceEvent[]; sqlite: EvidenceEvent[]; threadId?: string },
  warnings: string[],
) {
  const state: TurnState = {
    turns: [],
    byTurn: new Map(),
    ended: new Set(),
    users: new Set(),
  };
  const context: EvidenceEvent[] = [];
  const unmatched: EvidenceEvent[] = [];
  attachJsonl(state, { ...input, context }, warnings);
  for (const event of input.sqlite) {
    if (invalid(event, input.threadId, warnings) || !event.turnId) {
      unmatched.push(event);
      continue;
    }
    const group = state.byTurn.get(event.turnId) ?? newTurn(state, event);
    group.events.push(event);
  }
  return [
    ...unbound(context, "会话上下文与未归属记录"),
    ...state.turns,
    ...unbound(unmatched, "SQLite 未关联记录与会话信息"),
  ];
}
