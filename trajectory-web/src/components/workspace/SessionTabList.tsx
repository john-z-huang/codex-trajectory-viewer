import type { MouseEvent } from "react";
import type { SessionTab } from "../../types/session.ts";
import { sessionDisplayTitle } from "../../lib/session-identity.ts";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import type { SessionWorkspaceProps } from "./workspace-model.ts";
function closeTab(
  props: SessionWorkspaceProps,
  event: MouseEvent<HTMLButtonElement>,
  tab: SessionTab,
) {
  event.stopPropagation();
  const operationId = createLogId();
  browserLogger.log(
    "browser_tab",
    { action: "close", tab_id: tab.id, operation_id: operationId },
    { operation_id: operationId, tab_id: tab.id },
  );
  props.onPanelClosed?.(tab.id);
  props.dispatchTabs({ type: "close", id: tab.id });
}
function TabButton({
  props,
  tab,
}: {
  props: SessionWorkspaceProps;
  tab: SessionTab;
}) {
  const session = props.sessions.find((item) => item.id === tab.sessionId);
  const label = session
    ? sessionDisplayTitle(session, tab.sessionId)
    : tab.sessionId;
  const selected = tab.id === props.tabState.activeTabId;
  return (
    <div className={`session-tab ${selected ? "active" : ""}`} key={tab.id}>
      <button
        id={`session-tab-${tab.id}`}
        className="session-tab-select"
        type="button"
        role="tab"
        aria-selected={selected}
        aria-controls={`session-panel-${tab.id}`}
        title={label}
        onClick={() => {
          if (selected) return;
          const operationId = createLogId();
          browserLogger.log(
            "browser_tab",
            { action: "reactivate", tab_id: tab.id, operation_id: operationId },
            { operation_id: operationId, tab_id: tab.id },
          );
          props.dispatchTabs({ type: "activate", id: tab.id });
        }}
      >
        {label}
      </button>
      <button
        className="session-tab-close"
        type="button"
        aria-label={`关闭会话标签：${label}`}
        title="关闭标签"
        onClick={(event) => closeTab(props, event, tab)}
      >
        ×
      </button>
    </div>
  );
}
export function SessionTabList(props: SessionWorkspaceProps) {
  return (
    <div className="session-tabs" role="tablist" aria-label="已打开的会话">
      {props.tabState.tabs.map((tab) => (
        <TabButton props={props} tab={tab} key={tab.id} />
      ))}
    </div>
  );
}
