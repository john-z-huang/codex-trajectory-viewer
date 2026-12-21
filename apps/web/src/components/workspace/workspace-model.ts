import type { Dispatch, ReactNode } from "react";
import type { SessionPanelProps } from "./SessionPanel.tsx";
import type { SessionListItem } from "../../types/api.ts";
import type {
  SessionTabsState,
  SessionTabsAction,
  OpenSession,
} from "../../types/session.ts";
export interface SessionWorkspaceProps {
  sessions: readonly SessionListItem[];
  tabState: SessionTabsState;
  dispatchTabs: Dispatch<SessionTabsAction>;
  activeSession?: SessionListItem;
  activeTabId?: string;
  refreshVersion: number;
  loading: boolean;
  error?: ReactNode;
  onRefresh(): void | Promise<void>;
  onOpenSession: OpenSession;
  onRequestStart?: SessionPanelProps["onRequestStart"];
  onRequestSettled?: SessionPanelProps["onRequestSettled"];
  onRelatedSessions?: SessionPanelProps["onRelatedSessions"];
  onPanelClosed?(panelId: string): void;
}
