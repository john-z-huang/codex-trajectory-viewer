import { sessionKindLabel } from "../../lib/session-identity.ts";
import type { useSessionEvidence } from "../session-evidence/index.ts";
import type { TaskTreeModel, TreeSessionProps } from "./types.ts";

export function SessionHeading({
  tree,
  session,
}: {
  tree: TaskTreeModel;
  session: TreeSessionProps;
}) {
  return (
    <header className="task-tree-session-heading">
      <span>
        {sessionKindLabel(session.detail)}
        {session.run ? " · 本次执行" : ""}
      </span>
      <h3>{session.detail.title || session.detail.preview || "未命名会话"}</h3>
      <p>
        {tree.turns.length} 个轮次 ·{" "}
        {tree.turns.reduce(
          (sum, turn) =>
            sum +
            turn.nodes.reduce((count, node) => count + node.children.length, 0),
          0,
        )}{" "}
        次子任务执行 ·{" "}
        {tree.turns.reduce((sum, turn) => sum + turn.nodes.length, 0)}{" "}
        个推进节点
      </p>
      {session.detail.cwd && (
        <p className="task-tree-session-context">
          {session.detail.cwd}
          {typeof session.detail.model === "string"
            ? ` · ${session.detail.model}`
            : ""}
        </p>
      )}
    </header>
  );
}

export function TaskProgress({
  data,
  prefix,
}: {
  data: ReturnType<typeof useSessionEvidence>;
  prefix: boolean;
}) {
  const complete = data.rolloutComplete && data.historyComplete;
  const sqliteStatus = data.historyComplete
    ? "SQLite 历史已读完"
    : "SQLite 历史分批读取";
  return (
    <div className="task-tree-progress">
      <span role="status">
        JSONL {data.loadedLines} / {data.totalLines} 行 ·{" "}
        {prefix ? "仅继承 JSONL" : sqliteStatus}
      </span>
      {(!complete || data.error) && (
        <button type="button" disabled={data.loading} onClick={data.loadMore}>
          {data.loading ? "正在读取…" : "继续加载记录"}
        </button>
      )}
      {complete && <span className="task-tree-complete">来源读取完成</span>}
      {data.error && (
        <p className="warning" role="alert">
          {data.error}
        </p>
      )}
    </div>
  );
}
