import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { readJson, toRequestError } from "../api.ts";
import { initialWorkspace, workspaceReducer } from "../tabs.ts";
import type { LogFile, LogList } from "../types.ts";
function useListState() {
  const [files, setFiles] = useState<LogFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState(0);
  const flight = useRef<AbortController | null>(null);
  return {
    files,
    setFiles,
    loading,
    setLoading,
    error,
    setError,
    warnings,
    setWarnings,
    flight,
  };
}
type ListState = ReturnType<typeof useListState>;
async function loadFiles(state: ListState) {
  state.flight.current?.abort();
  const controller = new AbortController();
  state.flight.current = controller;
  state.setLoading(true);
  state.setError("");
  try {
    const value = await readJson<LogList>("/api/logs", {
      signal: controller.signal,
    });
    if (!controller.signal.aborted) {
      state.setFiles(value.files);
      state.setWarnings(value.warnings);
    }
  } catch (failure) {
    if (!controller.signal.aborted)
      state.setError(toRequestError(failure).message);
  } finally {
    if (!controller.signal.aborted) state.setLoading(false);
  }
}
function useFileList() {
  const state = useListState();
  const load = useCallback(() => loadFiles(state), []);
  useEffect(() => {
    void load();
    return () => state.flight.current?.abort();
  }, [load]);
  return { ...state, loadFiles: load };
}
function nextTab(key: string, index: number, count: number): number | null {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  return null;
}
function filterFiles(
  files: LogFile[],
  filter: { date: string; source: string; query: string },
) {
  return files.filter(
    (file) =>
      (!filter.date || file.date === filter.date) &&
      (!filter.source || file.source === filter.source) &&
      (!filter.query ||
        (file.date + " " + file.name)
          .toLowerCase()
          .includes(filter.query.toLowerCase())),
  );
}
export function useWorkspace() {
  const list = useFileList();
  const [{ tabs, activeId, notice: tabNotice }, dispatch] = useReducer(
    workspaceReducer,
    initialWorkspace,
  );
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [source, setSource] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const dates = [...new Set(list.files.map((file) => file.date))]
    .sort()
    .reverse();
  const filtered = filterFiles(list.files, { date, source, query });
  function tabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = nextTab(event.key, index, tabs.length);
    if (next === null) return;
    event.preventDefault();
    dispatch({ type: "activate", id: tabs[next].id });
    document.getElementById("tab-" + tabs[next].id)?.focus();
  }
  return {
    ...list,
    tabs,
    activeId,
    tabNotice,
    dispatch,
    query,
    setQuery,
    date,
    setDate,
    source,
    setSource,
    refreshKey,
    setRefreshKey,
    dates,
    filtered,
    visible: filtered.slice(0, 500),
    open: (file: LogFile) => dispatch({ type: "open", file }),
    close: (id: string) => dispatch({ type: "close", id }),
    tabKey,
  };
}
export type WorkspaceModel = ReturnType<typeof useWorkspace>;
