import type { ReactNode } from "react";
import { agentStatusLabel, formatDate } from "../../lib/formatters.ts";
import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import { SessionSourceTabs } from "./SessionSourceTabs.tsx";
import { SqliteSupplement, type SqliteSupplementProps } from "../sqlite/index.ts";
import { Timeline, type TimelineProps } from "../timeline/index.ts";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";

export interface SessionDetailProps extends
  Pick<TimelineProps, "tabId" | "rollout" | "currentLine" | "pageLoading" | "searchLoading" | "active" | "onNavigateLine" | "onSearch" | "onRevisionStale">,
  Pick<SqliteSupplementProps, "historyLoading" | "historySearchLoading" | "onLoadHistoryPage" | "onSearchHistory"> {
  detail: SessionMetadataDto;
  timeline: readonly TimelineDisplayFields[];
  onOpenSession?: (sessionId: string) => void;
}

export function SessionDetail({
  detail,
  tabId,
  timeline,
  rollout,
  currentLine,
  pageLoading,
  searchLoading,
  active = true,
  historyLoading,
  historySearchLoading,
  onNavigateLine,
  onSearch,
  onRevisionStale,
  onLoadHistoryPage,
  onSearchHistory,
  onOpenSession,
}: SessionDetailProps) {
  return (
    <>
      <div className="session-header">
        <div>
          <div className="eyebrow">
            {detail.archived ? "归档会话" : "活动会话"}<span>·</span>{detail.filename}
          </div>
          <h1>{sessionDisplayTitle(detail, "未命名会话")}</h1>
          <p>
            {detail.cwd || "工作目录未知"}
            {detail.model ? ` · ${detail.model}` : ""}
            {detail.tokens_used != null ? ` · ${detail.tokens_used} tokens` : ""}
            {" "}<span>·</span>{" "}
            {formatDate(detail.updatedAt ?? detail.timestamp) as ReactNode}
            {detail.source ? ` · ${detail.source}` : ""}
          </p>
        </div>
        <div className="event-count"><strong>{rollout?.totalLines ?? timeline.length}</strong><small>条记录</small></div>
      </div>

      {detail.agent && (
        <div className="agent-context">
          <span>子代理执行记录</span>
          <strong>{sessionDisplayTitle(detail, detail.sessionId)}</strong>
          {detail.agent.nickname && detail.agent.agentPath && <small>{detail.agent.nickname}</small>}
          {detail.agent.role && <small>角色：{detail.agent.role}</small>}
        </div>
      )}

      {!!detail.subagents?.length && (
        <section className="subagent-section" aria-label="子代理执行记录">
          <div className="timeline-label">
            <h2>子代理执行记录</h2>
            <span>{detail.subagents.length} 个关联子代理</span>
          </div>
          <div className="subagent-list">
            {detail.subagents.map((child) => {
              const label = sessionDisplayTitle(child, child.threadId);
              return (
                <article
                  className={`subagent-card ${child.available ? "" : "unavailable"}`}
                  key={child.threadId}
                >
                  <div className="subagent-copy">
                    <strong>{label}</strong>
                    <small>
                      {child.agent?.role ? `角色：${child.agent.role} · ` : ""}
                      {agentStatusLabel(child.activityStatus)}
                      {"archived" in child && child.archived ? " · 已归档" : ""}
                    </small>
                    {child.reason && <p>{child.reason}</p>}
                  </div>
                  {child.available && child.id
                    ? (
                      <button
                        type="button"
                        onClick={() => onOpenSession?.(child.id)}
                        aria-label={`打开子代理轨迹：${label}`}
                      >
                        查看完整轨迹
                      </button>
                    )
                    : <span className="subagent-unavailable">记录不可用</span>}
                </article>
              );
            })}
          </div>
        </section>
      )}

      <SessionSourceTabs
        active={active}
        tabId={tabId}
        jsonl={(sourceActive) => (
          <Timeline
            entries={timeline}
            rollout={rollout}
            currentLine={currentLine}
            pageLoading={pageLoading}
            searchLoading={searchLoading}
            sessionId={detail.id}
            tabId={tabId}
            active={sourceActive}
            onNavigateLine={onNavigateLine}
            onSearch={onSearch}
            onRevisionStale={onRevisionStale}
          />
        )}
        sqlite={(sourceActive) => (
          <SqliteSupplement
            sources={detail.supplement}
            active={sourceActive}
            historyLoading={historyLoading}
            historySearchLoading={historySearchLoading}
            onLoadHistoryPage={onLoadHistoryPage}
            onSearchHistory={onSearchHistory}
            revision={detail.supplementRevision}
            tabId={tabId}
          />
        )}
      />
    </>
  );
}
