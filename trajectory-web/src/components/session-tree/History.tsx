import { useMemo, type ReactNode } from "react";
import type { TreeHistoryPrefix } from "../../types/api.ts";
import type { TreeSessionProps } from "./types.ts";
import { useExpandedBranch } from "./useAutomaticReading.ts";

interface HistoryProps {
  session: TreeSessionProps;
  render(session: TreeSessionProps): ReactNode;
}

function Prefix({
  prefix,
  session,
  render,
}: HistoryProps & { prefix: TreeHistoryPrefix }) {
  const { source, lineLimit, rollout, endByteOffset } = prefix;
  const detail = useMemo(
    () => ({ ...source, supplement: [], subagents: [] }),
    [source],
  );
  const { open, entered, toggle } = useExpandedBranch(
    Boolean(session.active && session.expandAll),
  );
  const label = "继承历史 · " + source.filename;
  return (
    <details
      className="task-tree-history"
      data-history-id={source.id}
      open={open}
      onToggle={(event) => toggle(event.currentTarget.open)}
    >
      <summary>
        {source.archived ? "已归档 · " : ""}继承前 {lineLimit} 行 ·{" "}
        {endByteOffset} 字节
      </summary>
      <BranchSource prefix={prefix} session={session} />
      {(open || entered) && lineLimit > 0 && (
        <div hidden={!open}>
          {render({
            ...session,
            detail,
            rollout,
            lineLimit,
            active: session.active && open,
            instanceId: JSON.stringify([
              session.instanceId,
              source.id,
              rollout.revision,
            ]),
            ancestors: [...session.ancestors, source.sessionId],
            path: [...session.path, label],
          })}
        </div>
      )}
    </details>
  );
}

// Each prefix owns its revision and locator namespace. Never mix a base file's
// session_meta, SQLite rows or discarded suffix into the current thread.
export function InheritedHistory(props: HistoryProps) {
  const { session } = props;
  const history = session.detail.treeHistory;
  if (!history || session.run) return null;
  return (
    <>
      {history.warning && (
        <p className="warning" role="status">
          继承历史不完整。{history.warning}
        </p>
      )}
      {history.prefixes.map((prefix) => (
        <Prefix key={prefix.source.id} prefix={prefix} {...props} />
      ))}
    </>
  );
}

function BranchSource({
  prefix,
  session,
}: {
  prefix: TreeHistoryPrefix;
  session: TreeSessionProps;
}) {
  const { source, rollout, lineLimit } = prefix;
  const remainder = rollout.totalLines - lineLimit;
  return (
    <>
      <p className="task-tree-note">{source.filename}</p>
      {remainder > 0 && (
        <p>
          回退后的旧分支有 {remainder} 行未纳入当前执行路径。
          {session.onOpenSession && (
            <button
              type="button"
              onClick={() =>
                session.onOpenSession?.(source.id, {
                  source: "jsonl",
                  position: lineLimit + 1,
                  revision: rollout.revision,
                })
              }
            >
              查看旧分支
            </button>
          )}
        </p>
      )}
    </>
  );
}
