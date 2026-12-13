import { useState } from "react";
import type { OpenSession } from "../../types/session.ts";
import { SqliteSessionInfo } from "../sqlite/index.ts";
import type { AgentStatus, AggregateSnapshot } from "./store.ts";

interface Actions {
  onOpenSession?: OpenSession;
  retry: (id: string) => void;
}
function Progress({ status }: { status: AgentStatus }) {
  const { data, error, agent } = status;
  if (!data) return <span>{error || agent.reason || "等待读取"}</span>;
  const history = data.sources.find(
    (s) => s.database === "thread_history_1.sqlite",
  );
  const missing = history?.tables.some((t) => t.rows.length)
    ? "仅 SQLite · 缺少 rollout"
    : "缺少 rollout · 未找到 SQLite 历史";
  return (
    <span>
      {agent.sessionId
        ? `JSONL ${data.loadedLines} / ${data.totalLines}`
        : missing}
      {history?.tables.map((t) => (
        <span key={t.table}>
          {" "}
          · {t.table === "thread_turns" ? "轮次" : "条目"} {t.rows.length} /{" "}
          {t.pagination?.totalRows ?? t.rows.length}
        </span>
      ))}
    </span>
  );
}
function Metadata({ status }: { status: AgentStatus }) {
  const { agent, data } = status;
  const identity = agent.identity;
  return (
    <>
      <p>
        线程 {agent.threadId} · 深度 {agent.depth}{" "}
        {agent.archived && "· 已归档"}
      </p>
      <p>
        父线程 {agent.parentThreadId ?? "—"} · {agent.evidence.join(" / ")}
      </p>
      {identity && (
        <p>
          {[identity.agentPath, identity.nickname, identity.role]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {data && (
        <>
          <details>
            <summary>来源版本</summary>
            <p>JSONL {data.revision ?? "不可用"}</p>
            <p>SQLite {data.supplementRevision ?? "不可用"}</p>
          </details>
          {data.sources
            .filter((s) => s.database !== "thread_history_1.sqlite")
            .map((s) =>
              s.tables.map((table) => (
                <SqliteSessionInfo
                  key={table.table}
                  database={s.database}
                  table={table}
                />
              )),
            )}
        </>
      )}
    </>
  );
}
function AgentLine({
  status,
  actions,
}: {
  status: AgentStatus;
  actions: Actions;
}) {
  const { agent, data, error, warnings } = status;
  const [open, setOpen] = useState(false);
  const id = agent.sessionId;
  return (
    <div className="aggregate-agent-line" data-agent={agent.threadId}>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <strong>{agent.label}</strong> · <Progress status={status} />
          {!!warnings.length && " · " + warnings.length + " 条说明"}
        </summary>
        {open && (
          <>
            <Metadata status={status} />
            {warnings.map((w) => (
              <p key={w} className="warning">
                {w}
              </p>
            ))}
            {id && actions.onOpenSession && (
              <button type="button" onClick={() => actions.onOpenSession?.(id)}>
                打开单会话
              </button>
            )}
          </>
        )}
      </details>
      {data && error && <p className="warning">{error}</p>}
      {error && !status.continuing && (
        <button type="button" onClick={() => actions.retry(agent.threadId)}>
          重试此代理
        </button>
      )}
    </div>
  );
}

export function SourceStatus({
  snapshot,
  actions,
}: {
  snapshot: AggregateSnapshot;
  actions: Actions;
}) {
  const { agents, model } = snapshot;
  const problems = agents.filter(
    (s) => s.error || s.agent.reason || s.warnings.length,
  );
  return (
    <details className="aggregate-sources">
      <summary>
        代理与来源 · {agents.length} 个代理
        {problems.length > 0 && " · " + problems.length + " 个有提示"}
        {model.warnings.length > 0 &&
          " · " + model.warnings.length + " 条关联警告"}
      </summary>
      {model.warnings.map((w) => (
        <p key={w} className="warning">
          {w}
        </p>
      ))}
      {agents.map((status) => (
        <AgentLine
          key={status.agent.threadId}
          status={status}
          actions={actions}
        />
      ))}
    </details>
  );
}
