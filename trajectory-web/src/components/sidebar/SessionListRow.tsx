import type { ReactNode, RefCallback } from "react";
import { formatDate } from "../../lib/formatters.ts";
import {
  normalizedAgentPath,
  sessionDisplayTitle,
  sessionKindLabel,
} from "../../lib/session-identity.ts";
import type { SessionListItem } from "../../types/api.ts";
import type { SessionNode, SidebarRow } from "../../lib/session-groups.ts";

interface SessionListRowProps {
  row: Exclude<SidebarRow, { kind: "project" }>;
  index: number;
  size: number;
  activeSessionId?: string;
  onOpenSession(id: string): void;
  onToggle(key: string): void;
  rowRef: RefCallback<HTMLDivElement>;
}

export function SessionListRow(props: SessionListRowProps) {
  const { row, index, size, rowRef } = props;
  return (
    <div
      className={`project-group-row project-group-session ${row.last ? "project-group-last-session" : ""}`}
      data-virtual-key={row.key}
      data-virtual-index={index}
      style={{ paddingInlineStart: Math.min(row.depth, 6) * 14 }}
      role="listitem"
      aria-setsize={size}
      aria-posinset={index + 1}
      ref={rowRef}
    >
      {row.kind === "aggregate" ? (
        <SessionGroupToggle {...props} />
      ) : (
        <SessionRecordButton {...props} />
      )}
    </div>
  );
}

function SessionGroupToggle({ row, index, onToggle }: SessionListRowProps) {
  const { node } = row;
  const title = node.session ? sessionDisplayTitle(node.session) : node.title;
  return (
    <button
      type="button"
      className="session-toggle session-group-toggle"
      data-sidebar-key={row.key}
      data-sidebar-index={index}
      aria-expanded={row.expanded}
      aria-label={`${row.expanded ? "收起" : "展开"}会话组：${title}`}
      onClick={() => onToggle(node.key)}
    >
      <span aria-hidden="true">{row.expanded ? "▾" : "▸"}</span>
      <span className="session-copy">
        <strong>{title}</strong>
        <small>{node.count} 个会话</small>
      </span>
    </button>
  );
}

function SessionRecordButton({
  row,
  index,
  activeSessionId,
  onOpenSession,
}: SessionListRowProps) {
  const { node, session } = row;
  if (!session)
    return (
      <span className="session-missing-parent">
        {node.title}
        <small>{node.count} 个子会话</small>
      </span>
    );
  return (
    <button
      data-sidebar-key={row.key}
      data-sidebar-index={index}
      className={`session-item ${activeSessionId === session.id ? "active" : ""}`}
      onClick={() => onOpenSession(session.id)}
      aria-current={activeSessionId === session.id ? "page" : undefined}
      aria-label={`打开会话：${sessionDisplayTitle(session)}${session.guardian ? "，Guardian会话" : session.agent ? `，子代理会话，父会话：${session.agent.parentTitle || session.agent.parentThreadId || "未知"}` : ""}`}
    >
      <span
        className={`session-icon ${session.archived ? "archived" : ""}`}
        aria-label={session.archived ? "已归档" : "活动会话"}
      >
        {session.archived ? "◷" : "◉"}
      </span>
      <SessionCopy node={row.node} session={session} />
    </button>
  );
}

function SessionCopy({
  node,
  session,
}: {
  node: SessionNode;
  session: SessionListItem;
}) {
  return (
    <span className="session-copy">
      <strong>{sessionDisplayTitle(session)}</strong>
      {(session.agent || session.guardian) && (
        <span
          className={`session-agent-badge ${session.agent?.conflict ? "conflict" : ""}`}
        >
          {sessionKindLabel(session)}
        </span>
      )}
      <small>
        {node.warning
          ? node.warning
          : session.guardian
            ? "Guardian会话"
            : session.agent
              ? `父会话：${session.agent.parentTitle || session.agent.parentThreadId || "未知"}`
              : "主会话"}
      </small>
      <SessionMetadata session={session} />
    </span>
  );
}

function SessionMetadata({ session }: { session: SessionListItem }) {
  return (
    <>
      {" "}
      <small>
        {
          (normalizedAgentPath(session) ||
            session.model ||
            "模型未知") as ReactNode
        }
        {session.agent?.role ? ` · ${session.agent.role}` : ""}
        {session.tokens_used != null ? ` · ${session.tokens_used} tokens` : ""}
      </small>
      <small>
        {formatDate(session.updatedAt ?? session.timestamp) as ReactNode} ·{" "}
        {session.archived ? "已归档" : "活动"}
        {session.source ? ` · ${session.source}` : ""}
      </small>
    </>
  );
}
