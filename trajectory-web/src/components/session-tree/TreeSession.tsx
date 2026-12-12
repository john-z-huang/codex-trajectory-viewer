import { useMemo } from "react";
import {
  buildSessionEvidence,
  useSessionEvidence,
} from "../session-evidence/index.ts";
import { SessionHeading, TaskProgress } from "./SessionStatus.tsx";
import { buildTaskTree } from "./model.ts";
import { scopeTaskTree } from "./execution-scope.ts";
import { ChildTaskSummary, TaskNodeButton, TurnBranch } from "./TreeNodes.tsx";
import { useChildWindow } from "./useChildWindow.ts";
import { useTreeSelection } from "./useTreeSelection.ts";
import {
  useAutomaticReading,
  useExpandedBranch,
} from "./useAutomaticReading.ts";
import type {
  ChildTask,
  TaskNode,
  TaskTreeModel,
  TreeSessionProps,
} from "./types.ts";

function ChildTaskBranch({
  child,
  session,
}: {
  child: ChildTask;
  session: TreeSessionProps;
}) {
  const { open, entered, toggle } = useExpandedBranch(
    Boolean(session.expandAll && session.active),
  );
  const blocked =
    session.ancestors.includes(child.link.threadId) ||
    session.ancestors.length >= 12;
  return (
    <li
      className="task-tree-child"
      data-tree-thread={child.link.threadId}
      data-tree-run={child.id}
    >
      <details
        open={open}
        onToggle={(event) => toggle(event.currentTarget.open)}
      >
        <ChildTaskSummary child={child} />
        {(open || entered) && (
          <div hidden={!open}>
            {child.link.agent?.conflict && (
              <p className="warning">
                父会话关系存在冲突，此处保留已发现的关联。
              </p>
            )}
            {blocked ? (
              <p className="warning">
                检测到循环关联或达到展示深度上限，停止展开。
              </p>
            ) : (
              <ChildTaskContent
                child={child}
                session={session}
                active={session.active && open}
              />
            )}
          </div>
        )}
      </details>
    </li>
  );
}

function ChildTaskContent({
  child,
  session,
  active,
}: {
  child: ChildTask;
  session: TreeSessionProps;
  active: boolean;
}) {
  if (!child.link.available)
    return (
      <p className="task-tree-note">
        {child.link.reason || "关联记录不可用"}。活动证据仍可在本轮查看。
      </p>
    );
  if (!child.scope.parentTurnId && !child.scope.childTurnId)
    return (
      <p className="task-tree-note">
        未记录本次命令的轮次关联，暂不展开子代理的其它会话内容。
      </p>
    );
  return (
    <LoadedChild
      key={child.id}
      child={child}
      session={session}
      active={active}
    />
  );
}

function LoadedChild({
  child,
  session,
  active,
}: {
  child: ChildTask;
  session: TreeSessionProps;
  active: boolean;
}) {
  const resource = useChildWindow(
    child.link.available ? child.link.id : "",
    active,
  );
  if (resource.error)
    return (
      <p role="alert" className="warning">
        {resource.error}{" "}
        <button type="button" onClick={resource.retry}>
          重试子任务
        </button>
      </p>
    );
  if (!resource.detail)
    return (
      <p role="status" className="task-tree-note">
        正在读取子任务…
      </p>
    );
  return (
    <TreeSession
      {...session}
      detail={resource.detail}
      rollout={resource.detail.rollout}
      active={active}
      run={child}
      instanceId={`${session.instanceId}/${child.id}`}
      ancestors={[...session.ancestors, resource.detail.sessionId]}
      path={[
        ...session.path,
        resource.detail.title || resource.detail.preview || "未命名子任务",
      ]}
    />
  );
}

function SessionOutline({
  tree,
  session,
}: {
  tree: TaskTreeModel;
  session: TreeSessionProps;
}) {
  const unassigned = tree.children
    .filter((child) => !child.nodeId)
    .map((child) => (
      <ChildTaskBranch
        key={child.id}
        child={child}
        session={{ ...session, path: [...session.path, "所属轮次未确定"] }}
      />
    ));
  return (
    <ol className="task-tree-branches">
      {tree.turns.map((turn, index) => (
        <TurnBranch
          key={turn.id}
          turn={turn}
          session={session}
          initiallyOpen={index < 2}
          renderChildren={(node, branchSession) => (
            <DelegationBranch node={node} tree={tree} session={branchSession} />
          )}
        />
      ))}
      {!!unassigned.length && (
        <li className="task-tree-unassigned">
          <h4>关联子任务 · 所属轮次未确定</h4>
          <ol className="task-tree-branches">{unassigned}</ol>
        </li>
      )}
      {!!tree.context.length && <ContextBranch tree={tree} session={session} />}
      {!tree.turns.length && !tree.context.length && (
        <li className="task-tree-note">尚无可展示的推进记录。</li>
      )}
    </ol>
  );
}

function DelegationBranch({
  node,
  tree,
  session,
}: {
  node: TaskNode;
  tree: TaskTreeModel;
  session: TreeSessionProps;
}) {
  const attached = tree.children.filter((child) => child.nodeId === node.id);
  if (!attached.length) return null;
  return (
    <ol className="task-tree-branches task-tree-delegation">
      {attached.map((child) => (
        <ChildTaskBranch key={child.id} child={child} session={session} />
      ))}
    </ol>
  );
}

function ContextBranch({
  tree,
  session,
}: {
  tree: TaskTreeModel;
  session: TreeSessionProps;
}) {
  return (
    <li className="task-tree-context">
      <details>
        <summary>会话上下文与未归属记录</summary>
        <ol className="task-tree-branches">
          {tree.context.map((node) => (
            <TaskNodeButton
              key={node.id}
              node={node}
              session={{
                ...session,
                path: [...session.path, "会话上下文与未归属记录"],
              }}
            />
          ))}
        </ol>
      </details>
    </li>
  );
}

export function TreeSession(session: TreeSessionProps) {
  const data = useSessionEvidence(session);
  useAutomaticReading(data, Boolean(session.expandAll && session.active));
  const timeline = useMemo(
    () => buildSessionEvidence(data),
    [data.entries, data.sources, data.rolloutComplete, data.historyComplete],
  );
  const tree = useMemo(
    () =>
      session.run
        ? scopeTaskTree(timeline, session.run.scope, session.detail.subagents)
        : buildTaskTree(timeline, session.detail.subagents),
    [timeline, session.detail.subagents, session.run?.scope],
  );
  useTreeSelection(tree, session);
  return (
    <section
      className="task-tree-session"
      data-tree-session={session.detail.sessionId}
    >
      <SessionHeading tree={tree} session={session} />
      <TaskProgress data={data} />
      {tree.notice && (
        <p className="task-tree-note" role="status">
          {tree.notice}
        </p>
      )}
      {!!timeline.warnings.length && (
        <details className="task-tree-warnings">
          <summary>来源与关联说明（{timeline.warnings.length}）</summary>
          {timeline.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </details>
      )}
      <SessionOutline tree={tree} session={session} />
    </section>
  );
}
