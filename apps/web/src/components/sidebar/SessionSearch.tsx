import { useMemo, useState } from "react";
import {
  buildSessionGroups,
  projectSidebarRows,
} from "../../lib/session-groups.ts";
import type { SessionListItem } from "../../types/api.ts";
import { SessionSearchList } from "./SessionSearchList.tsx";
import { useSidebarWindow } from "./useSidebarWindow.ts";
import { useSidebarNavigation } from "./useSidebarNavigation.ts";
import type { useProjectSearch } from "../../hooks/useProjectSearch.ts";
import { PinnedProjectsDialog } from "./PinnedProjectsDialog.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { projectName } from "../../lib/projects.ts";

export interface SessionSearchProps {
  sessions: readonly SessionListItem[];
  activeSessionId?: string;
  onOpenSession(sessionId: string): void;
  onRefresh(): void | Promise<void>;
  loading: boolean;
  pinnedProjects?: string[];
  projectSearch?: ReturnType<typeof useProjectSearch>;
  onProjectsChanged?(): void;
}

interface SearchHeaderProps {
  projectSearch?: SessionSearchProps["projectSearch"];
  search: string;
  loading: boolean;
  onSearch(value: string): void;
  onRefresh(): void | Promise<void>;
}

function SearchHeader({
  projectSearch,
  search,
  loading,
  onSearch,
  onRefresh,
}: SearchHeaderProps) {
  const placeholder = projectSearch?.selected
    ? "筛选项目内的会话或 ID"
    : "搜索项目或会话";
  return (
    <>
      <div className="side-heading">
        <span>会话</span>
        <button
          className="icon-button"
          onClick={onRefresh}
          disabled={loading}
          aria-label="刷新会话"
          title="刷新会话"
        >
          ↻
        </button>
      </div>
      {projectSearch && <ProjectPicker state={projectSearch} />}
      <label className="search-box">
        <span>⌕</span>
        <input
          aria-label={placeholder}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={placeholder}
        />
      </label>
    </>
  );
}

function projectGroups(sessions: readonly SessionListItem[], paths?: string[]) {
  const groups = buildSessionGroups(sessions);
  if (!paths) return groups;
  const byPath = new Map(groups.map((group) => [group.cwd, group]));
  const ordered = paths.map(
    (cwd) =>
      byPath.get(cwd) ?? {
        key: cwd,
        name: projectName(cwd),
        cwd,
        latest: 0,
        sessions: [],
        roots: [],
        rootSessionCount: 0,
      },
  );
  return [...ordered, ...groups.filter((group) => !group.cwd)];
}

interface ListProps extends Pick<
  SessionSearchProps,
  "sessions" | "activeSessionId" | "onOpenSession" | "pinnedProjects"
> {
  search: string;
  label: string;
  empty?: string;
  showThreadId?: boolean;
  showTotalCount?: boolean;
}

function ProjectList(props: ListProps) {
  const { sessions, activeSessionId, search, pinnedProjects } = props;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const projects = useMemo(
    () => projectGroups(sessions, pinnedProjects),
    [sessions, pinnedProjects],
  );
  const rows = useMemo(
    () => projectSidebarRows(projects, { search, expanded, collapsed }),
    [projects, search, expanded, collapsed],
  );
  const viewport = useSidebarWindow(rows, search);
  const navigation = useSidebarNavigation({
    rows,
    activeSessionId,
    listRef: viewport.listRef,
    virtualWindow: viewport.virtualWindow,
  });
  function toggleGroup(key: string) {
    navigation.focusRow(`aggregate:${key}`);
    setExpanded((current) => toggle(current, key));
  }
  return (
    <SessionSearchList
      label={props.label}
      showThreadId={props.showThreadId}
      showTotalCount={props.showTotalCount}
      empty={props.empty}
      collapsed={collapsed}
      onToggleProject={(key) => setCollapsed((current) => toggle(current, key))}
      rows={rows}
      search={search}
      activeSessionId={activeSessionId}
      viewport={viewport}
      navigation={navigation}
      onOpenSession={props.onOpenSession}
      onToggle={toggleGroup}
    />
  );
}

function toggle(current: ReadonlySet<string>, key: string) {
  const next = new Set(current);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

function SearchResults({
  projectSearch,
  activeSessionId,
  onOpenSession,
}: SessionSearchProps) {
  if (!projectSearch?.search.trim()) return null;
  const { search, rows, pending, error } = projectSearch;
  return (
    <>
      <div className="project-section-heading temporary">
        <strong>搜索结果</strong>
        <span>未置顶</span>
      </div>
      <ProjectList
        showTotalCount
        search={search}
        sessions={rows}
        activeSessionId={activeSessionId}
        onOpenSession={onOpenSession}
        empty={pending ? "正在搜索…" : error || "没有其他匹配的项目或会话"}
        label="临时搜索结果"
      />
    </>
  );
}

function SelectedProject(props: SessionSearchProps) {
  const { projectSearch } = props;
  if (!projectSearch?.selected) return null;
  return (
    <>
      <div className="project-section-heading">
        <strong>项目会话</strong>
        <button type="button" onClick={() => projectSearch.selectProject()}>
          返回置顶
        </button>
      </div>
      <ProjectList
        key={projectSearch.selected.id}
        showThreadId
        label="项目会话列表"
        search={projectSearch.search}
        sessions={projectSearch.rows}
        onOpenSession={props.onOpenSession}
        activeSessionId={props.activeSessionId}
        empty={projectSearch.pending ? "正在读取会话…" : projectSearch.error}
      />
    </>
  );
}

function ProjectSections(props: SessionSearchProps & { search: string }) {
  const { projectSearch, pinnedProjects } = props;
  const [editing, setEditing] = useState(false);
  const empty = props.loading
    ? "正在读取置顶项目…"
    : "还没有置顶项目。点击「修改」添加，或在上方搜索。";
  return (
    <>
      <div className="project-section-heading">
        <strong>置顶项目列表</strong>
        {pinnedProjects && (
          <button onClick={() => setEditing(true)} aria-haspopup="dialog">
            修改
          </button>
        )}
      </div>
      <ProjectList
        {...props}
        label="置顶项目列表"
        empty={pinnedProjects?.length === 0 ? empty : undefined}
      />
      <SearchResults {...props} />
      {editing && (
        <PinnedProjectsDialog
          paths={pinnedProjects ?? []}
          suggestions={[
            ...new Set(projectSearch?.rows.map((s) => s.cwd).filter(Boolean)),
          ]}
          close={() => setEditing(false)}
          onSaved={() => props.onProjectsChanged?.()}
        />
      )}
    </>
  );
}

export function SessionSearch(props: SessionSearchProps) {
  const [local, setLocal] = useState("");
  const { search, setSearch } = props.projectSearch ?? {
    search: local,
    setSearch: setLocal,
  };
  return (
    <>
      <SearchHeader
        projectSearch={props.projectSearch}
        search={search}
        loading={props.loading}
        onSearch={setSearch}
        onRefresh={props.onRefresh}
      />
      {props.projectSearch?.selected ? (
        <SelectedProject {...props} />
      ) : (
        <ProjectSections {...props} search={search} />
      )}
    </>
  );
}
