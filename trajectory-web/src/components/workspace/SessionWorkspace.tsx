import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { SessionTabList } from "./SessionTabList.tsx";
import { SessionPanels } from "./SessionPanels.tsx";
import type { SessionWorkspaceProps } from "./workspace-model.ts";
export type { SessionWorkspaceProps } from "./workspace-model.ts";
export function SessionWorkspace(props: SessionWorkspaceProps) {
  return (
    <section className="content">
      <WorkspaceHeader
        activeSession={props.activeSession}
        onRefresh={props.onRefresh}
        loading={props.loading}
      />
      {props.error && (
        <div className="error-banner" role="alert">
          {props.error}
        </div>
      )}
      <SessionTabList {...props} />
      <SessionPanels {...props} />
    </section>
  );
}
