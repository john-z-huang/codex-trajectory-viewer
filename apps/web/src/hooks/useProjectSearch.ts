import { useEffect, useState } from "react";
import { projectSessions } from "../lib/project-requests.ts";
import type { SessionListItem } from "../types/api.ts";

interface Result {
  query: string;
  version: number;
  rows: SessionListItem[];
  error: string;
}
const empty: SessionListItem[] = [];

export function useProjectSearch(version: number) {
  const [search, setSearch] = useState("");
  const query = search.trim();
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!query) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const rows = await projectSessions(signal, query);
        if (!signal.aborted) setResult({ query, version, rows, error: "" });
      } catch (error) {
        if (!signal.aborted)
          setResult({
            query,
            version,
            rows: empty,
            error: error instanceof Error ? error.message : "搜索失败",
          });
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, version]);
  const current =
    result?.query === query && result.version === version ? result : undefined;
  return {
    search,
    setSearch,
    rows: current?.rows ?? empty,
    pending: !!query && !current,
    error: current?.error,
  };
}
