import type { EventEvidence, EvidenceGroup } from "./types.ts";

interface TurnState {
  groups: EvidenceGroup[];
  byTurn: Map<string, EvidenceGroup>;
  current: EvidenceGroup | null;
  ended: boolean;
  previousUserType: string | null;
  previousUserText: unknown;
  userGroups: Set<string>;
}
function newTurn(state: TurnState, turnId: string | null): EvidenceGroup {
  const number = state.groups.length + 1;
  const group = {
    id: `turn-${number}`,
    title: `第 ${number} 轮${turnId ? "" : "（按用户消息划分）"}`,
    turnId,
    events: [],
  };
  state.groups.push(group);
  if (turnId) state.byTurn.set(turnId, group);
  state.current = group;
  state.ended = false;
  state.previousUserType = null;
  state.previousUserText = null;
  return group;
}
function explicitTurn(state: TurnState, event: EventEvidence): EvidenceGroup {
  const existing = state.byTurn.get(event.turnId!);
  if (existing) {
    state.current = existing;
    return existing;
  }
  // 用户消息有时先于 turn_context；此时补充 ID，而不是再造一轮。
  if (state.current && !state.current.turnId && !state.ended) {
    state.current.turnId = event.turnId;
    state.current.title = state.current.title.replace("（按用户消息划分）", "");
    for (const previous of state.current.events)
      previous.turnId ??= event.turnId;
    state.byTurn.set(event.turnId!, state.current);
    return state.current;
  }
  return newTurn(state, event.turnId);
}
function isUser(event: EventEvidence): boolean {
  return event.type === "user_message" || event.entry.kind === "user";
}
function chooseGroup(
  state: TurnState,
  event: EventEvidence,
): EvidenceGroup | null {
  if (event.turnId) return explicitTurn(state, event);
  if (!isUser(event)) return state.current;
  const duplicateProjection =
    state.previousUserType !== null &&
    state.previousUserType !== event.type &&
    state.previousUserText === event.entry.text;
  if (
    state.current &&
    !state.ended &&
    (!state.userGroups.has(state.current.id) || duplicateProjection)
  ) {
    state.previousUserType = event.type;
    state.previousUserText = event.entry.text;
    return state.current;
  }
  const group = newTurn(state, null);
  state.previousUserType = event.type;
  state.previousUserText = event.entry.text;
  return group;
}
export function groupJsonl(events: EventEvidence[]) {
  const context: EvidenceGroup = {
    id: "context",
    title: "会话上下文与未归属记录",
    turnId: null,
    events: [],
  };
  const state: TurnState = {
    groups: [],
    byTurn: new Map(),
    current: null,
    ended: false,
    previousUserType: null,
    previousUserText: null,
    userGroups: new Set(),
  };
  for (const event of events) {
    const group = chooseGroup(state, event) ?? context;
    group.events.push(event);
    if (isUser(event)) state.userGroups.add(group.id);
    event.turnId ??= group.turnId;
    if (
      [
        "task_complete",
        "task_completed",
        "turn_complete",
        "turn_completed",
        "turn_aborted",
      ].includes(event.type)
    )
      state.ended = true;
    if (["assistant", "tool-call", "tool-result"].includes(event.entry.kind))
      state.previousUserType = null;
  }
  return {
    groups: context.events.length ? [context, ...state.groups] : state.groups,
    byTurn: state.byTurn,
  };
}
export function attachSqlite(
  state: ReturnType<typeof groupJsonl>,
  events: EventEvidence[],
) {
  const unmatched: EvidenceGroup = {
    id: "unmatched",
    title: "SQLite 未关联记录与会话信息",
    turnId: null,
    events: [],
  };
  for (const event of events) {
    const group = event.turnId ? state.byTurn.get(event.turnId) : null;
    (group ?? unmatched).events.push(event);
  }
  if (unmatched.events.length) state.groups.push(unmatched);
  return state.groups;
}
