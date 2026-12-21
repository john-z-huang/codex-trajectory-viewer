import { SessionListRow } from "./SessionListRow.tsx";
import type { SidebarWindow } from "./useSidebarWindow.ts";
import type { SidebarNavigation } from "./useSidebarNavigation.ts";
import type { SidebarRow } from "../../lib/session-groups.ts";

interface SessionSearchListProps {
  label: string;
  showThreadId?: boolean;
  showTotalCount?: boolean;
  collapsed: ReadonlySet<string>;
  onToggleProject(key: string): void;
  empty?: string;
  rows: readonly SidebarRow[];
  search: string;
  activeSessionId?: string;
  viewport: SidebarWindow;
  navigation: SidebarNavigation;
  onOpenSession(id: string): void;
  onToggle(key: string): void;
}

interface SidebarRowProps extends SessionSearchListProps {
  row: SidebarRow;
  index: number;
}

function ProjectHeading({ row, index, ...props }: SidebarRowProps) {
  const group = row.group;
  const expanded = !props.collapsed.has(group.key);
  return (
    <div
      className="project-group-row project-group-heading-row"
      data-virtual-key={row.key}
      data-virtual-index={index}
      data-sidebar-index={index}
      role="listitem"
      aria-setsize={props.rows.length}
      aria-posinset={index + 1}
      ref={props.viewport.getRowRef(row.key)}
    >
      <button
        type="button"
        className="project-heading"
        title={group.cwd || "项目未知"}
        aria-expanded={expanded}
        onClick={() => props.onToggleProject(group.key)}
      >
        <span className="project-heading-copy">
          <strong>{group.name}</strong>
          <small>{group.cwd || "工作目录未知"}</small>
        </span>
        <span
          title={
            props.showTotalCount ? undefined : "仅统计主会话（Root Agent）"
          }
        >
          {props.showTotalCount
            ? group.sessions.length
            : group.rootSessionCount}
        </span>
      </button>
    </div>
  );
}

function SidebarRowView(props: SidebarRowProps) {
  const { row, index } = props;
  if (row.kind === "project") return <ProjectHeading {...props} />;
  return (
    <SessionListRow
      row={row}
      showThreadId={props.showThreadId}
      index={index}
      size={props.rows.length}
      activeSessionId={props.activeSessionId}
      onOpenSession={props.onOpenSession}
      onToggle={props.onToggle}
      rowRef={props.viewport.getRowRef(row.key)}
    />
  );
}

function Spacer({ height }: { height: number }) {
  return (
    <div
      className="sidebar-virtual-spacer"
      role="presentation"
      aria-hidden="true"
      style={{ height }}
    />
  );
}

export function SessionSearchList(props: SessionSearchListProps) {
  const { rows, viewport, navigation } = props;
  const { range } = viewport.virtualWindow;
  const start = Math.min(range.start, rows.length);
  const end = Math.min(range.end, rows.length);
  return (
    <div
      className="session-list"
      ref={viewport.setListRef}
      role="list"
      aria-label={props.label}
      aria-setsize={rows.length}
      tabIndex={0}
      onKeyDown={navigation.onKeyDown}
      onFocusCapture={navigation.onFocusCapture}
    >
      <Spacer height={range.offsetTop} />
      {rows.slice(start, end).map((row, offset) => (
        <SidebarRowView
          {...props}
          key={row.key}
          row={row}
          index={start + offset}
        />
      ))}
      <Spacer height={range.offsetBottom} />
      {!rows.length && (
        <p className="empty-list">
          {props.empty ??
            (props.search ? "没有匹配的项目或会话" : "未发现会话记录")}
        </p>
      )}
    </div>
  );
}
