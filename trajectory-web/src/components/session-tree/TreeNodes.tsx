import { useEffect, useState, type ReactNode } from "react";
import { formatDate } from "../../lib/formatters.ts";
import { LifeDetails } from "../timeline/index.ts";
import { TurnUsage } from "./ExecutionDetails.tsx";
import type {
  ChildTask,
  TaskNode,
  TaskTurn,
  TreeSessionProps,
} from "./types.ts";
export function ChildTaskSummary({ child }: { child: ChildTask }) {
  return (
    <summary>
      <span className="task-tree-child-label">本次子任务</span>
      <strong>{child.label}</strong>
      <span className="task-tree-status">
        {child.events.at(-1)?.entry.subagentActivity?.label ?? "状态未记录"}
        {child.link.available ? " · 展开内部过程" : " · 轨迹未发现"}
      </span>
    </summary>
  );
}

export function SourceBadges({ node }: { node: TaskNode }) {
  const sources = [...new Set(node.events.map((event) => event.source))];
  return (
    <span className="task-tree-sources">
      {sources.map((source) => (
        <span key={source} data-source={source}>
          {source === "jsonl" ? "JSONL" : "SQLite"}
        </span>
      ))}
    </span>
  );
}

export function TaskNodeButton({
  node,
  session,
  children,
}: {
  node: TaskNode;
  session: TreeSessionProps;
  children?: ReactNode;
}) {
  const selected =
    session.selection?.sessionId === session.detail.id &&
    session.selection.instanceId === session.instanceId &&
    session.selection.node.id === node.id;
  return (
    <li className={`task-tree-node ${node.kind}`} data-tree-kind={node.kind}>
      <button
        type="button"
        className="task-tree-node-button"
        aria-pressed={selected}
        onClick={() =>
          session.onSelect({
            sessionId: session.detail.id,
            instanceId: session.instanceId,
            sessionTitle: session.detail.title || session.detail.preview,
            revision: session.rollout?.revision,
            path: [...session.path, node.title],
            node,
          })
        }
      >
        <span className="task-tree-node-top">
          <strong>{node.title}</strong>
          <SourceBadges node={node} />
        </span>
        {node.preview && (
          <span className="task-tree-preview">{node.preview}</span>
        )}
        <NodePosition node={node} />
      </button>
      {children}
    </li>
  );
}

function NodePosition({ node }: { node: TaskNode }) {
  const event =
    node.events.find((event) => event.source === "jsonl") ?? node.events[0];
  return (
    <small className="task-tree-node-meta">
      {event.timestamp && (
        <time dateTime={event.timestamp}>{formatDate(event.timestamp)}</time>
      )}
      {event.source === "jsonl" && <span>L{event.entry.lineNumber}</span>}
      <span>{node.events.length} 条来源记录</span>
      {node.inference && <span>推断状态</span>}
      {node.replayed && <span>重复答复 × {node.replayed}</span>}
    </small>
  );
}

interface TurnBranchProps {
  turn: TaskTurn;
  session: TreeSessionProps;
  renderChildren(node: TaskNode, session: TreeSessionProps): ReactNode;
  initiallyOpen: boolean;
}
export function TurnBranch({
  turn,
  session,
  renderChildren,
  initiallyOpen,
}: TurnBranchProps) {
  const [open, setOpen] = useState(initiallyOpen);
  useEffect(() => {
    if (session.expandAll) setOpen(true);
  }, [session.expandAll]);
  const request = turn.nodes.find((node) => node.kind === "request");
  return (
    <li className="task-tree-turn" data-turn-id={turn.turnId ?? undefined}>
      <details
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          <strong>{turn.title}</strong>
          <span className="task-tree-status">{turn.status}</span>
          <span className="task-tree-turn-preview">
            {request?.preview || `${turn.nodes.length} 个推进节点`}
          </span>
        </summary>
        {open && (
          <>
            {turn.rootTurnId && (
              <p className="task-tree-note">关联起始轮次：{turn.rootTurnId}</p>
            )}
            <TurnNodes
              turn={turn}
              session={session}
              renderChildren={renderChildren}
            />
          </>
        )}
      </details>
    </li>
  );
}

function TurnNodes({
  turn,
  session,
  renderChildren,
}: Omit<TurnBranchProps, "initiallyOpen">) {
  const [limit, setLimit] = useState(200);
  const turnSession = { ...session, path: [...session.path, turn.title] };
  return (
    <>
      <LifeDetails life={turn.model} />
      {turn.promptDropped && (
        <p className="warning">协议报告本次请求未写入会话。</p>
      )}
      <TurnUsage turn={turn} />
      <TurnBoundary turn={turn} session={turnSession} />
      <ol className="task-tree-branches">
        {turn.nodes.slice(0, limit).map((node) => (
          <TaskNodeButton key={node.id} node={node} session={turnSession}>
            {renderChildren(node, {
              ...turnSession,
              path: [...turnSession.path, node.title],
            })}
          </TaskNodeButton>
        ))}
      </ol>
      {turn.nodes.length > limit && (
        <button
          type="button"
          className="task-tree-more"
          onClick={() => setLimit((value) => value + 200)}
        >
          显示更多节点（{turn.nodes.length - limit}）
        </button>
      )}
    </>
  );
}

function TurnBoundary({
  turn,
  session,
}: Pick<TurnBranchProps, "turn" | "session">) {
  const node = turn.boundary;
  if (!node) return null;
  return (
    <button
      type="button"
      className="turn-evidence-button"
      onClick={() =>
        session.onSelect({
          sessionId: session.detail.id,
          instanceId: session.instanceId,
          sessionTitle: session.detail.title || session.detail.preview,
          revision: session.rollout?.revision,
          path: [...session.path, node.title],
          node,
        })
      }
    >
      轮次证据 · {node.events.length} 条原始记录
    </button>
  );
}
