import { sessionKindLabel } from "../../lib/session-identity.ts";
import type { useSessionEvidence } from "../session-evidence/index.ts";
import type { TaskTreeModel, TreeSessionProps } from "./types.ts";

type HeadingProps = { tree: TaskTreeModel; session: TreeSessionProps };

function TurnJump({ tree }: { tree: TaskTreeModel }) {
  if (tree.turns.length < 2) return null;
  function jump(menu: HTMLSelectElement) {
    const session = menu.closest(".task-tree-session");
    const turns = session?.querySelectorAll<HTMLElement>(".task-tree-turn");
    const entries = Array.from(turns ?? []).filter(
      (turn) => turn.closest(".task-tree-session") === session,
    );
    const details = entries[menu.selectedIndex - 1]?.querySelector("details");
    if (!details) return;
    details.open = true;
    details.querySelector("summary")?.focus({ preventScroll: true });
    details.scrollIntoView({ block: "start" });
    menu.selectedIndex = 0;
  }
  return (
    <select
      className="tree-turn-jump"
      aria-label="跳转轮次"
      defaultValue=""
      onChange={(event) => jump(event.currentTarget)}
    >
      <option value="" disabled>
        跳转轮次
      </option>
      {tree.turns.map((turn) => {
        const request = turn.nodes.find((n) => n.kind === "request");
        return (
          <option key={turn.id} value={turn.id}>
            {turn.title} · {request?.preview.slice(0, 45) || turn.status}
          </option>
        );
      })}
    </select>
  );
}

export function SessionHeading({ tree, session }: HeadingProps) {
  const root = session.ancestors.length === 1;
  const { detail, expandAll, onToggleReading } = session;
  const title = detail.title || detail.preview || "未命名会话";
  const children = tree.turns.reduce(
    (sum, turn) =>
      sum + turn.nodes.reduce((n, node) => n + node.children.length, 0),
    0,
  );
  return (
    <header className="task-tree-session-heading">
      <div className="tree-session-title">
        <h3 title={title}>{title}</h3>
        <TurnJump tree={tree} />
        {root && (
          <button
            type="button"
            className="task-tree-expand"
            aria-pressed={expandAll}
            onClick={onToggleReading}
          >
            {expandAll ? "停止自动补全" : "展开并读取整棵树"}
          </button>
        )}
      </div>
      <div className="tree-session-info">
        <span>
          {sessionKindLabel(detail)}
          {session.run && " · 本次执行"}
        </span>
        <span>{tree.turns.length} 轮</span>
        {!!children && <span>{children} 次委派</span>}
        {typeof detail.model === "string" && detail.model && (
          <span>{detail.model}</span>
        )}
        {detail.cwd && (
          <span className="tree-session-cwd" title={detail.cwd}>
            {detail.cwd}
          </span>
        )}
      </div>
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
