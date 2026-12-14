import type { ReactNode } from "react";
import type { TaskTreeModel, TaskTurn } from "./types.ts";

interface RunBranchesProps {
  tree: TaskTreeModel;
  render(turn: TaskTurn, initiallyOpen: boolean): ReactNode;
}
export function RunBranches({ tree, render }: RunBranchesProps) {
  const first = new Set(tree.turns.slice(0, 2));
  return (
    <>
      {tree.runs.map((run) => {
        const only = run.attempts[0].turns[0];
        if (!run.nativeId && !only.attemptId)
          return render(only, first.has(only));
        return (
          <li key={run.id} className="task-tree-run" data-run-id={run.nativeId}>
            <h4>任务 {run.nativeId ?? "（未记录 ID）"}</h4>
            <ol className="task-tree-branches">
              {run.attempts.map((attempt, index) => (
                <li
                  key={attempt.turns[0].id}
                  data-attempt-id={attempt.turns[0].attemptId}
                >
                  <h5>
                    {attempt.turns[0].attemptId
                      ? "尝试 " +
                        (index + 1) +
                        " · " +
                        attempt.turns[0].attemptId
                      : "执行轮次"}
                  </h5>
                  <ol className="task-tree-branches">
                    {attempt.turns.map((turn) => render(turn, first.has(turn)))}
                  </ol>
                </li>
              ))}
            </ol>
          </li>
        );
      })}
      <OtherTurns
        turns={tree.rolledBack}
        render={render}
        title="已回退的轮次"
      />
      <OtherTurns
        turns={tree.supplemental}
        render={render}
        title="SQLite 补充轮次 · 当前分支未确认"
      />
    </>
  );
}

function OtherTurns({
  turns,
  render,
  title,
}: {
  turns: TaskTurn[];
  render: RunBranchesProps["render"];
  title: string;
}) {
  if (!turns.length) return null;
  return (
    <li>
      <details className="task-tree-history">
        <summary>
          {title}（{turns.length}）
        </summary>
        <ol className="task-tree-branches">
          {turns.map((turn) => render(turn, false))}
        </ol>
      </details>
    </li>
  );
}
