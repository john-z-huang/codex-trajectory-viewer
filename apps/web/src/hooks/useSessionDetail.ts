import { useCallback, useState, useRef, useEffect } from "react";
import type { HistoryPage } from "../types/api.ts";
import { page, prepend, filtered } from "../lib/history.ts";
type Notify = (version: number, panel: string, token: symbol) => void;
export interface UseSessionDetailOptions {
  active: boolean;
  panelId: string;
  onRequestStart?: Notify;
  onRequestSettled?: Notify;
}

function useHistoryState() {
  const [detail, setDetail] = useState<HistoryPage>();
  const [error, setError] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, retry] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const visited = useRef(new Set<string>());
  const cancel = useCallback(() => {
    if (pending.current) setCancelled(true);
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
  }, []);

  return {
    detail,
    cancelled,
    setCancelled,
    setDetail,
    error,
    setError,
    loading,
    setLoading,
    attempt,
    retry,
    pending,
    visited,
    cancel,
  };
}
type State = ReturnType<typeof useHistoryState>;
export interface OlderPageOptions {
  query?: string;
  kind?: string;
  allPages?: boolean;
}
function useFirstPage(
  state: State,
  request: { id: string; version: number },
  options: UseSessionDetailOptions,
) {
  const { id, version } = request;
  const { active, panelId, onRequestStart, onRequestSettled } = options;
  const {
    setDetail,
    setError,
    setLoading,
    attempt,
    pending,
    visited,
    setCancelled,
  } = state;
  useEffect(() => {
    const token = Symbol();
    const controller = new AbortController();
    onRequestStart?.(version, panelId, token);
    setLoading(true);
    setError("");
    setCancelled(false);
    setDetail(undefined);
    visited.current.clear();
    void page(id, controller.signal, { active })
      .then((result) => {
        if (!controller.signal.aborted) setDetail(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
        onRequestSettled?.(version, panelId, token);
      });
    return () => {
      controller.abort();
      pending.current?.abort();
      pending.current = null;
    };
  }, [id, version, panelId, attempt, onRequestStart, onRequestSettled]);
}
async function readOlder(
  state: State,
  controller: AbortController,
  filter: OlderPageOptions,
) {
  const { query, kind = "", allPages } = filter;
  const { visited, setDetail } = state;
  let current = state.detail;
  while (current?.nextCursor) {
    const cursor = current.nextCursor;
    const older = await page(current.summary.id, controller.signal, { cursor });
    controller.signal.throwIfAborted();
    visited.current.add(cursor);
    current = prepend(current, older, visited.current);
    setDetail(current);
    if (!allPages && (!query || filtered(older.turns, query, kind).length))
      break;
  }
}
export function useSessionDetail(
  id: string,
  version: number,
  options: UseSessionDetailOptions,
) {
  const state = useHistoryState();
  useFirstPage(state, { id, version }, options);
  const {
    detail,
    error,
    loading,
    pending,
    cancel,
    retry,
    setError,
    setLoading,
  } = state;
  const { active } = options;
  useEffect(() => {
    if (!active && pending.current) cancel();
  }, [active, cancel]);
  async function loadMore(options: OlderPageOptions = {}) {
    if (!detail?.nextCursor || pending.current) return;
    const controller = (pending.current = new AbortController());
    state.setCancelled(false);
    setLoading(true);
    setError("");
    try {
      await readOlder(state, controller, options);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "读取失败");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }
  return {
    detail,
    loading,
    error,
    cancelled: state.cancelled,
    retry: () => retry((a) => a + 1),
    loadMore,
    cancel,
  };
}
