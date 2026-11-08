import type { LogFile } from "./types.ts";

export interface WorkspaceState {
  tabs: LogFile[];
  activeId: string | null;
  notice: string;
}

export type WorkspaceAction =
  | { type: "open"; file: LogFile }
  | { type: "activate"; id: string }
  | { type: "close"; id: string };

export const initialWorkspace: WorkspaceState = {
  tabs: [],
  activeId: null,
  notice: "",
};

export function workspaceReducer(
  state: WorkspaceState,
  action: WorkspaceAction,
): WorkspaceState {
  if (action.type === "open") return openFile(state, action.file);
  if (action.type === "activate")
    return state.tabs.some((file) => file.id === action.id)
      ? { ...state, activeId: action.id }
      : state;
  if (action.type === "close") return closeFile(state, action.id);
  return state;
}
function openFile(state: WorkspaceState, file: LogFile): WorkspaceState {
  if (state.tabs.some((existing) => existing.id === file.id))
    return { ...state, activeId: file.id, notice: "" };
  if (state.tabs.length >= 8)
    return { ...state, notice: "最多同时打开 8 个文件，请先关闭一个标签。" };
  return { tabs: [...state.tabs, file], activeId: file.id, notice: "" };
}
function closeFile(state: WorkspaceState, id: string): WorkspaceState {
  const index = state.tabs.findIndex((file) => file.id === id);
  if (index < 0) return state;
  const tabs = state.tabs.filter((file) => file.id !== id);
  return {
    tabs,
    activeId:
      state.activeId === id
        ? (tabs[Math.max(0, index - 1)]?.id ?? null)
        : state.activeId,
    notice: "",
  };
}
