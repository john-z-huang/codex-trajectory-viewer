import type { SessionTabsAction, SessionTabsState } from "../types/session.ts";

export function createEmptySessionTabs(): SessionTabsState {
  return { tabs: [], activeTabId: null };
}

export function sessionTabsReducer(
  state: SessionTabsState,
  action: SessionTabsAction,
): SessionTabsState {
  switch (action?.type) {
    case "open":
      return openTab(state, action);
    case "activate":
      return state.tabs.some((tab) => tab.id === action.id)
        ? { ...state, activeTabId: action.id }
        : state;
    case "close":
      return closeTab(state, action);
    default:
      return state;
  }
}

function openTab(
  state: SessionTabsState,
  action: Extract<SessionTabsAction, { type: "open" }>,
): SessionTabsState {
  if (typeof action.sessionId !== "string" || !action.sessionId.trim())
    return state;
  const existing = state.tabs.find((tab) => tab.sessionId === action.sessionId);
  if (existing) {
    if (action.destination)
      return {
        ...state,
        activeTabId: existing.id,
        tabs: state.tabs.map((t) =>
          t === existing ? { ...t, destination: action.destination } : t,
        ),
      };
    return state.activeTabId === existing.id
      ? state
      : { ...state, activeTabId: existing.id };
  }
  if (!action.id || state.tabs.some((tab) => tab.id === action.id))
    return state;
  const tab = {
    id: action.id,
    sessionId: action.sessionId,
    ...(action.destination ? { destination: action.destination } : {}),
  };
  return { tabs: [...state.tabs, tab], activeTabId: tab.id };
}
function closeTab(
  state: SessionTabsState,
  action: Extract<SessionTabsAction, { type: "close" }>,
): SessionTabsState {
  const index = state.tabs.findIndex((tab) => tab.id === action.id);
  if (index < 0) return state;
  const tabs = state.tabs.filter((tab) => tab.id !== action.id);
  const activeTabId =
    state.activeTabId === action.id
      ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null)
      : state.activeTabId;
  return { tabs, activeTabId };
}
