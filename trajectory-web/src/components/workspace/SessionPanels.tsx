import { SessionPanel } from "./SessionPanel.tsx";
import type { SessionWorkspaceProps } from "./workspace-model.ts";
function SessionWelcome({ count }: { count: number }) {
  return (
    <div className="welcome">
      <div className="welcome-symbol">⌘</div>
      <h1>{count ? "选择一个会话" : "还没有发现会话"}</h1>
      <p>
        {count
          ? "从左侧列表打开一段本地 Codex 运行轨迹。"
          : "确认 CODEX_HOME 指向包含 sessions 或 archived_sessions 的目录，然后刷新。"}
      </p>
    </div>
  );
}
export function SessionPanels(props: SessionWorkspaceProps) {
  return (
    <div className="session-tab-panels">
      {props.tabState.tabs.map((tab) => (
        <section
          className="session-tab-panel"
          id={`session-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`session-tab-${tab.id}`}
          hidden={tab.id !== props.tabState.activeTabId}
          key={tab.id}
        >
          <SessionPanel
            sessionId={tab.sessionId}
            sessions={props.sessions}
            destination={tab.destination}
            panelId={tab.id}
            refreshVersion={props.refreshVersion}
            operationId={props.operationIdForTab?.(tab.id)}
            active={tab.id === props.activeTabId}
            onRequestStart={props.onRequestStart}
            onRequestSettled={props.onRequestSettled}
            onOpenSession={props.onOpenSession}
          />
        </section>
      ))}
      {!props.tabState.tabs.length && (
        <SessionWelcome count={props.sessions.length} />
      )}
    </div>
  );
}
