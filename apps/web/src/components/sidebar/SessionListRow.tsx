import type { RefCallback } from "react";
import { formatDate } from "../../lib/formatters.ts";
import { archiveLabel } from "../../lib/projects.ts";
import {
  normalizedAgentPath,
  sessionDisplayTitle,
  sessionKindLabel,
} from "../../lib/session-identity.ts";
import type { SessionListItem } from "../../types/api.ts";
import type { AggregateRow, SessionRow } from "../../lib/session-groups.ts";

interface SessionListRowProps {
  row: SessionRow | AggregateRow;
  showThreadId?: boolean;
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
        <SessionGroupToggle row={row} index={index} onToggle={props.onToggle} />
      ) : (
        <SessionRecordButton
          row={row}
          showThreadId={props.showThreadId}
          index={index}
          activeSessionId={props.activeSessionId}
          onOpenSession={props.onOpenSession}
        />
      )}
    </div>
  );
}

interface SessionGroupToggleProps {
  row: AggregateRow;
  index: number;
  onToggle(key: string): void;
}

function unlinkedAgentLabel({ node }: AggregateRow) {
  const { session } = node;
  if (node.parent || !session || (!session.guardian && !session.agent))
    return "";
  return `${sessionKindLabel(session)} · ${node.warning ?? "父会话未知"}`;
}

function SessionGroupToggle({ row, index, onToggle }: SessionGroupToggleProps) {
  const { node } = row;
  const title = node.session ? sessionDisplayTitle(node.session) : node.title;
  const unlinked = unlinkedAgentLabel(row);
  return (
    <button
      type="button"
      className="session-toggle session-group-toggle"
      data-sidebar-key={row.key}
      data-sidebar-index={index}
      aria-expanded={row.expanded}
      aria-label={`${row.expanded ? "收起" : "展开"}会话组：${title}${unlinked ? "，" + unlinked : ""}`}
      onClick={() => onToggle(node.key)}
    >
      <span aria-hidden="true">{row.expanded ? "▾" : "▸"}</span>
      <span className="session-copy">
        <strong>{title}</strong>
        <small>
          {unlinked && `${unlinked} · `}
          {node.count} 个会话
        </small>
      </span>
    </button>
  );
}

interface SessionRecordButtonProps {
  row: SessionRow;
  showThreadId?: boolean;
  index: number;
  activeSessionId?: string;
  onOpenSession(id: string): void;
}

function sessionDescription(
  session: SessionListItem,
  warning?: string,
): string {
  if (warning) return warning;
  if (session.guardian) return "Guardian会话";
  if (!session.agent) return "主会话";
  return `父会话：${session.agent.parentTitle || session.agent.parentThreadId || "未知"}`;
}

function openSessionLabel(session: SessionListItem): string {
  const label = `打开会话：${sessionDisplayTitle(session)}`;
  if (session.guardian) return `${label}，Guardian会话`;
  if (session.agent)
    return `${label}，子代理会话，${sessionDescription(session)}`;
  return label;
}

function SessionRecordButton({
  row,
  showThreadId,
  index,
  activeSessionId,
  onOpenSession,
}: SessionRecordButtonProps) {
  const { session } = row;
  const active = activeSessionId === session.id;
  const threadId = showThreadId
    ? (session.threadId ?? session.sessionId)
    : undefined;
  const label = openSessionLabel(session);
  return (
    <button
      data-sidebar-key={row.key}
      data-sidebar-index={index}
      className={`session-item ${active ? "active" : ""}`}
      onClick={() => onOpenSession(session.id)}
      aria-current={active ? "page" : undefined}
      aria-label={threadId ? `${label}，${threadId}` : label}
      title={showThreadId ? session.title : undefined}
    >
      <span
        className={`session-icon ${session.archived ? "archived" : ""}`}
        aria-label={
          session.archived === false ? "活动会话" : archiveLabel(session)
        }
      >
        {session.archived ? "◷" : "◉"}
      </span>
      <SessionCopy
        session={session}
        warning={row.node.warning}
        threadId={threadId}
      />
    </button>
  );
}

function SessionCopy({
  session,
  warning,
  threadId,
}: {
  session: SessionListItem;
  warning?: string;
  threadId?: string;
}) {
  return (
    <span className="session-copy">
      <strong>{sessionDisplayTitle(session)}</strong>
      {threadId && (
        <small className="project-session-id" title={threadId}>
          {threadId}
        </small>
      )}
      {(session.agent || session.guardian) && (
        <span
          className={`session-agent-badge ${session.agent?.conflict ? "conflict" : ""}`}
        >
          {sessionKindLabel(session)}
        </span>
      )}
      <small>{sessionDescription(session, warning)}</small>
      <SessionMetadata session={session} />
    </span>
  );
}

function sessionModel(session: SessionListItem): string | number {
  const agentPath = normalizedAgentPath(session);
  if (agentPath) return agentPath;
  if (typeof session.model === "string" || typeof session.model === "number")
    return session.model || "模型未知";
  return "模型未知";
}

function sessionDate(session: SessionListItem): string | number {
  const value = session.updatedAt ?? session.timestamp;
  if (typeof value === "string" || typeof value === "number")
    return formatDate(value);
  return "时间未知";
}

function SessionMetadata({ session }: { session: SessionListItem }) {
  return (
    <>
      <small>
        {sessionModel(session)}
        {session.agent?.role ? ` · ${session.agent.role}` : ""}
        {session.tokens_used != null ? ` · ${session.tokens_used} tokens` : ""}
      </small>
      <small>
        {sessionDate(session)} · {archiveLabel(session)}
        {session.source ? ` · ${session.source}` : ""}
      </small>
    </>
  );
}
