import { useEffect, useState } from "react";
import {
  localProjects,
  projectSessions,
  sessionsByProject,
} from "../lib/project-requests.ts";
import type { ProjectDto, SessionListItem } from "../types/api.ts";

interface Result {
  query: string;
  projectId: string;
  version: number;
  rows: SessionListItem[];
  error: string;
}
const empty: SessionListItem[] = [];

function useResults(version: number, query: string, projectId: string) {
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!query && !projectId) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(
      async () => {
        try {
          const rows = projectId
            ? await sessionsByProject(projectId, signal)
            : await projectSessions(signal, query);
          if (!signal.aborted)
            setResult({ query, projectId, version, rows, error: "" });
        } catch (error) {
          if (!signal.aborted)
            setResult({
              query,
              projectId,
              version,
              rows: empty,
              error: error instanceof Error ? error.message : "搜索失败",
            });
        }
      },
      projectId ? 0 : 300,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, projectId, version]);
  if (
    result?.query === query &&
    result.projectId === projectId &&
    result.version === version
  )
    return result;
}

interface Catalog {
  version: number;
  projects: ProjectDto[];
  error?: string;
}

function useCatalog(enabled: boolean, version: number) {
  const [catalog, setCatalog] = useState<Catalog>();
  const current = catalog?.version === version ? catalog : undefined;
  useEffect(() => {
    if (!enabled || current) return;
    const controller = new AbortController();
    const { signal } = controller;
    localProjects(signal).then(
      (projects) => {
        if (!signal.aborted) setCatalog({ version, projects });
      },
      (reason: unknown) => {
        if (!signal.aborted)
          setCatalog({
            version,
            projects: [],
            error: reason instanceof Error ? reason.message : "读取项目失败",
          });
      },
    );
    return () => controller.abort();
  }, [enabled, version, current]);
  return current;
}

function usePicker(version: number) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<ProjectDto>();
  const catalog = useCatalog(open || !!chosen, version);
  const selected = catalog?.projects.find((p) => p.id === chosen?.id);
  const missing = chosen && catalog && !selected;
  return {
    open,
    setOpen,
    catalog,
    selected: selected ?? chosen,
    projectId: selected?.id ?? "",
    unavailable: missing ? catalog.error || "项目已不在列表中，请重新选择" : "",
    setChosen,
  };
}

export function useProjectSearch(version: number) {
  const [search, setSearch] = useState("");
  const { projectId, unavailable, setChosen, ...picker } = usePicker(version);
  const query = picker.selected ? "" : search.trim();
  const current = useResults(version, query, projectId);
  return {
    ...picker,
    search,
    setSearch,
    selectProject(project?: ProjectDto) {
      setSearch("");
      setChosen(project);
      picker.setOpen(false);
    },
    rows: current?.rows ?? empty,
    pending: !!(query || picker.selected) && !unavailable && !current,
    error: unavailable || current?.error,
  };
}
