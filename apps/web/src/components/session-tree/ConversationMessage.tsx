import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  BodyCursor,
  TimelineDisplayFields,
} from "../../types/timeline.ts";
import {
  asyncReply,
  messagePhase,
} from "../../lib/session-tree/turn-replies.ts";
import { EventContent, contentSummary } from "../timeline/index.ts";
import type { TaskNode, TreeSessionProps } from "./types.ts";

export interface NodeProps {
  node: TaskNode;
  session: TreeSessionProps;
}

const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function dayPrefix(date: Date) {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "";
  const sameYear = date.getFullYear() === today.getFullYear();
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "昨天 ";
  return (
    (sameYear ? "" : date.getFullYear() + "/") +
    (date.getMonth() + 1) +
    "/" +
    date.getDate() +
    " "
  );
}

export function NodeTime({ node }: Pick<NodeProps, "node">) {
  const stamp = node.events.find((event) => event.timestamp)?.timestamp;
  if (!stamp) return null;
  const date = new Date(stamp);
  return (
    <time dateTime={stamp} title={date.toLocaleString("zh-CN")}>
      {dayPrefix(date)}
      {clock.format(date)}
    </time>
  );
}

export function EvidenceButton({
  node,
  session,
  boundary,
}: NodeProps & { boundary?: boolean }) {
  const selected =
    session.selection?.instanceId === session.instanceId &&
    session.selection.node.id === node.id;
  const sources = [
    ...new Set(
      node.events.map((event) =>
        event.source === "jsonl" ? "JSONL" : "SQLite",
      ),
    ),
  ];
  return (
    <button
      type="button"
      className={boundary ? "turn-evidence-button" : "task-node-evidence"}
      aria-label={
        "查看" + node.title + "来源证据，" + node.events.length + " 条"
      }
      title={sources.join(" · ") + " · " + node.events.length + " 条原始记录"}
      aria-pressed={selected}
      onClick={(event) =>
        session.onSelect(
          {
            sessionId: session.detail.id,
            instanceId: session.instanceId,
            sessionTitle: session.detail.title || session.detail.preview,
            revision: session.rollout?.revision,
            supplementRevision: session.detail.supplementRevision,
            path: [...session.path, node.title],
            node,
          },
          event.currentTarget,
        )
      }
    >
      {boundary ? "轮次证据" : "证据"} {node.events.length}
    </button>
  );
}

export function NodeContent({
  entry,
  id,
}: {
  entry: TimelineDisplayFields;
  id: string;
}) {
  const [cursor, setCursor] = useState<BodyCursor>({
    partIndex: 0,
    fragmentIndex: 0,
    pageIndex: 0,
  });
  const summary = contentSummary(entry);
  if (!summary.visibleParts)
    return <span className="task-tree-note">没有可展示的正文</span>;
  return (
    <EventContent
      entry={entry}
      entryId={id}
      summary={summary}
      cursor={cursor}
      onBodyCursorChange={(_, next) => setCursor(next)}
    />
  );
}

function CopyMessage({ text }: { text: string }) {
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2000);
    return () => clearTimeout(timer);
  }, [notice]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制");
    } catch {
      setNotice("复制失败");
    }
  }
  return (
    <button
      type="button"
      className="tree-copy"
      aria-label="复制消息正文"
      onClick={copy}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <rect x="5" y="5" width="9" height="9" rx="2" />
        <path d="M3 11a2 2 0 0 1-1-2V4a2 2 0 0 1 2-2h5a2 2 0 0 1 2 1" />
      </svg>
      <span aria-live="polite">{notice || "复制"}</span>
    </button>
  );
}

// Match T3's height-based user-message disclosure, including reflow after opening evidence.
function MessageBody({ node }: Pick<NodeProps, "node">) {
  const content = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [tall, setTall] = useState(false);
  const entry = node.activity!.display;
  const foldable = node.kind === "request" && !contentSummary(entry).paged;
  useLayoutEffect(() => {
    const el = content.current;
    if (!foldable || !el) return;
    const measure = () => setTall(el.scrollHeight > 176);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [foldable, entry]);
  return (
    <div className="tree-message-body">
      <div className="tree-message-surface">
        <div
          className="tree-message-clip"
          data-collapsed={foldable && tall && !expanded}
        >
          <div ref={content}>
            <NodeContent entry={entry} id={node.id} />
          </div>
        </div>
        {foldable && tall && (
          <button
            type="button"
            className="tree-show-full"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "收起消息" : "显示完整消息"}
          </button>
        )}
      </div>
    </div>
  );
}

function messageText(node: TaskNode) {
  const entry = node.activity!.display;
  if (entry.contentParts?.length)
    return entry.contentParts
      .map((part) => part.text)
      .filter(Boolean)
      .join("\n");
  return typeof entry.text === "string" ? entry.text : "";
}

export function ConversationMessage({ node, session }: NodeProps) {
  const text = messageText(node);
  const phase = messagePhase(node);
  const label = phase === "commentary" ? "进度更新" : "Codex";
  const user = node.kind === "request";
  return (
    <li
      className="task-tree-node tree-message"
      data-tree-kind={node.kind}
      data-phase={phase}
      aria-label={user ? "用户请求" : node.title}
    >
      <MessageBody node={node} />
      <div className="tree-message-meta">
        {!user && <strong>{asyncReply(node) ? "异步通知" : label}</strong>}
        <NodeTime node={node} />
        {node.replayed && <span>已合并 {node.replayed} 次重复答复</span>}
        {!!text.trim() && <CopyMessage text={text} />}
      </div>
      <EvidenceButton node={node} session={session} />
    </li>
  );
}
