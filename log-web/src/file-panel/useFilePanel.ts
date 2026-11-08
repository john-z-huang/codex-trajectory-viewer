import { useEffect, useRef, useState } from "react";
import { pageUrl, readJson, toRequestError } from "../api.ts";
import type {
  LogFilters,
  LogPage,
  PageTarget,
  RequestError,
} from "../types.ts";
import type { FilePanelProps } from "./model.ts";
export const EMPTY_FILTERS: LogFilters = {
  level: "",
  source: "",
  q: "",
  operationId: "",
  requestId: "",
};
function usePanelState(props: FilePanelProps) {
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [target, setTarget] = useState<PageTarget>({ afterLine: 0 });
  const [history, setHistory] = useState<PageTarget[]>([]);
  const [jump, setJump] = useState("");
  const [data, setData] = useState<LogPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<RequestError | null>(null);
  const [epoch, setEpoch] = useState(0);
  const revision = useRef("");
  const refresh = useRef({ refreshKey: props.refreshKey, epoch });
  return {
    ...props,
    draft,
    setDraft,
    filters,
    setFilters,
    target,
    setTarget,
    history,
    setHistory,
    jump,
    setJump,
    data,
    setData,
    loading,
    setLoading,
    error,
    setError,
    epoch,
    setEpoch,
    revision,
    refresh,
  };
}
type PanelState = ReturnType<typeof usePanelState>;
function readPanel(state: PanelState) {
  const { file, refreshKey, epoch, filters, target, revision, refresh } = state;
  if (
    refresh.current.refreshKey !== refreshKey ||
    refresh.current.epoch !== epoch
  ) {
    revision.current = "";
    refresh.current = { refreshKey, epoch };
  }
  const controller = new AbortController();
  let current = true;
  state.setLoading(true);
  state.setError(null);
  readJson<LogPage>(
    pageUrl(file.id, { filters, target, revision: revision.current }),
    { signal: controller.signal },
  )
    .then((value) => {
      if (!current) return;
      revision.current = value.revision;
      state.setData(value);
    })
    .catch((failure: unknown) => {
      const error = toRequestError(failure);
      if (current && error.name !== "AbortError") state.setError(error);
    })
    .finally(() => {
      if (current) state.setLoading(false);
    });
  return () => {
    current = false;
    controller.abort();
  };
}
function navigation(state: PanelState) {
  function apply(next: LogFilters) {
    state.setDraft(next);
    state.setFilters(next);
    state.setTarget({ afterLine: 0 });
    state.setHistory([]);
  }
  function navigate(next: PageTarget) {
    state.setHistory((previous) => [...previous, state.target].slice(-100));
    state.setTarget(next);
  }
  function previous() {
    const target = state.history.at(-1);
    if (!target) return;
    state.setTarget(target);
    state.setHistory((value) => value.slice(0, -1));
  }
  function reload() {
    state.setHistory([]);
    state.setTarget({ afterLine: 0 });
    state.setEpoch((value) => value + 1);
  }
  function field(key: keyof LogFilters, value: string) {
    state.setDraft((previous) => ({ ...previous, [key]: value }));
  }
  function jumpToLine() {
    const line = Number(state.jump);
    if (Number.isSafeInteger(line) && line > 0) navigate({ line });
  }
  return { apply, navigate, previous, reload, field, jumpToLine };
}
export function useFilePanel(props: FilePanelProps) {
  const state = usePanelState(props);
  const { file, filters, target, refreshKey, epoch } = state;
  useEffect(
    () => readPanel(state),
    [file.id, filters, target, refreshKey, epoch],
  );
  return { ...state, ...navigation(state) };
}
export type PanelModel = ReturnType<typeof useFilePanel>;
