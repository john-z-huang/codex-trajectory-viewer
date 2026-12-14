import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  conversationRows,
  formatDuration,
  turnFields,
  type ConversationRow,
} from "../../lib/session-tree/conversation.ts";
import { workEntry } from "../../lib/session-tree/work-log.ts";
import { WorkGroup, WorkRow } from "./WorkLog.tsx";
import { ConversationMessage, EvidenceButton } from "./ConversationMessage.tsx";
import { LifeDetails } from "../timeline/index.ts";
import { TurnUsage } from "./ExecutionDetails.tsx";
import type {
  ChildTask,
  TaskNode,
  TaskTurn,
  TreeSessionProps,
} from "./types.ts";
export function ChildTaskSummary({
  child,
  open,
}: {
  child: ChildTask;
  open: boolean;
}) {
  const action = open ? "收起内部过程" : "展开内部过程";
  return (
    <summary>
      <span className="task-tree-child-label">本次子任务</span>
      <strong>{child.label}</strong>
      <span className="task-tree-status">
        {!child.nodeId && child.events.at(-1)?.entry.subagentActivity?.label}{" "}
        {child.link.available ? action : "轨迹未发现"}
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

export function ContextList({
  nodes,
  session,
}: {
  nodes: TaskNode[];
  session: TreeSessionProps;
}) {
  const [limit, setLimit] = useState(50);
  return (
    <>
      <ol className="tree-work-list">
        {nodes.slice(0, limit).map((node) => (
          <WorkRow
            key={node.id}
            entry={workEntry(node, session.detail.cwd)}
            session={session}
          />
        ))}
      </ol>
      {nodes.length > limit && (
        <button
          type="button"
          className="task-tree-more"
          onClick={() => setLimit((old) => old + 50)}
        >
          更多上下文（剩余 {nodes.length - limit} 条）
        </button>
      )}
    </>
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
  const request = turn.nodes.find((n) => n.kind === "request");
  return (
    <li className="task-tree-turn" data-turn-id={turn.turnId ?? undefined}>
      <details
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          <strong>{turn.title}</strong>
          {!open && (
            <span className="task-tree-turn-preview">
              {request?.preview || "执行记录"}
            </span>
          )}
          {turn.status !== "状态未记录" && (
            <span className="task-tree-status" data-status={turn.status}>
              {turn.status}
            </span>
          )}
          {open && <span className="tree-model">{turnFields(turn)}</span>}
          <span>{formatDuration(turn.model.durationMs)}</span>
        </summary>
        {open && (
          <TurnNodes
            turn={turn}
            session={session}
            renderChildren={renderChildren}
          />
        )}
      </details>
    </li>
  );
}

type TurnContentProps = Omit<TurnBranchProps, "initiallyOpen">;

function renderRow(
  row: ConversationRow,
  session: TreeSessionProps,
  children: TurnContentProps["renderChildren"],
) {
  switch (row.kind) {
    case "group":
      return (
        <WorkGroup
          key={"work-" + row.entries[0].node.id}
          group={row}
          session={session}
        />
      );
    case "message":
      return (
        <ConversationMessage
          key={row.node.id}
          node={row.node}
          session={session}
        />
      );
    case "entry": {
      const { node } = row.entry;
      return (
        <WorkRow key={node.id} entry={row.entry} session={session}>
          {!!node.children.length &&
            children(node, { ...session, path: [...session.path, node.title] })}
        </WorkRow>
      );
    }
  }
}

// Keep the latest answer in view even for a single turn with hundreds of visible rows.
function ConversationList({
  rows,
  session,
  renderChildren,
}: Omit<TurnContentProps, "turn"> & { rows: ConversationRow[] }) {
  const [limit, setLimit] = useState(200);
  const render = (row: ConversationRow) =>
    renderRow(row, session, renderChildren);
  const hidden = rows.length - limit;
  if (hidden <= 0 || session.expandAll)
    return <ol className="tree-conversation">{rows.map(render)}</ol>;
  return (
    <ol className="tree-conversation">
      {rows.slice(0, limit - 50).map(render)}
      <li>
        <button
          type="button"
          className="task-tree-more"
          onClick={() => setLimit((value) => value + 200)}
        >
          继续显示中间记录（剩余 {hidden} 条）
        </button>
      </li>
      {rows.slice(-50).map(render)}
    </ol>
  );
}

function TurnNodes({ turn, session, renderChildren }: TurnContentProps) {
  const { rows, context } = useMemo(
    () => conversationRows(turn, session.detail.cwd),
    [turn, session.detail.cwd],
  );
  const turnSession = { ...session, path: [...session.path, turn.title] };
  return (
    <>
      {turn.promptDropped && (
        <p className="warning">协议报告本次请求未写入会话。</p>
      )}
      {turn.model.warnings.map((warning) => (
        <p className="warning" key={warning}>
          {warning}
        </p>
      ))}
      <ConversationList
        rows={rows}
        session={turnSession}
        renderChildren={renderChildren}
      />
      <footer className="tree-turn-footer">
        <TurnDetails turn={turn} session={turnSession} context={context} />
        <TurnUsage turn={turn} />
        {turn.boundary && (
          <EvidenceButton node={turn.boundary} session={turnSession} boundary />
        )}
      </footer>
    </>
  );
}

function TurnDetails({
  turn,
  session,
  context,
}: {
  turn: TaskTurn;
  session: TreeSessionProps;
  context: TaskNode[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="tree-turn-details"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        轮次详情{context.length ? " · " + context.length + " 条上下文" : ""}
      </summary>
      {open && (
        <>
          <LifeDetails life={turn.model} />
          <TurnRefs turn={turn} />
          <ContextList nodes={context} session={session} />
        </>
      )}
    </details>
  );
}

function TurnRefs({ turn }: { turn: TaskTurn }) {
  const fields = [
    ["任务", turn.runId],
    ["尝试", turn.attemptId],
    ["轮次", turn.turnId],
    ["起始轮次", turn.rootTurnId],
    ["父轮次", turn.parentTurnId],
  ].filter(([, value]) => value);
  return (
    <dl className="task-native-refs">
      {fields.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>
            <code>{value}</code>
          </dd>
        </div>
      ))}
    </dl>
  );
}
