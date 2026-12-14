import type { SessionWorkspaceProps } from "./workspace-model.ts";
export function WorkspaceHeader(
  props: Pick<SessionWorkspaceProps, "activeSession" | "onRefresh" | "loading">,
) {
  return (
    <header className="topbar">
      <div className="breadcrumb">
        本地数据 <span>/</span>{" "}
        {props.activeSession?.archived ? "归档会话" : "会话详情"}
      </div>
      <div className="top-actions">
        <span className="local-badge">
          <span className="status-dot" />
          本地
        </span>
        <button
          className="refresh-button"
          onClick={props.onRefresh}
          disabled={props.loading}
        >
          {props.loading ? "刷新中…" : "↻　刷新"}
        </button>
      </div>
    </header>
  );
}
