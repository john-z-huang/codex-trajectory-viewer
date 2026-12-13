/** Identity fields used by both current summaries and older serialized sources. */
export interface AgentIdentity {
  threadId: string | null;
  parentThreadId: string | null;
  sourceParentThreadId: string | null;
  conflict: boolean;
  agentPath: string | null;
  nickname: unknown;
  role: unknown;
  depth: number | null;
  parentSessionId?: string | null;
  parentTitle?: string | null;
}

export interface SessionIdentity {
  id?: string;
  sessionId?: string;
  parentThreadId?: string;
  title?: string;
  preview?: string;
  cwd?: string;
  projectCwd?: string;
  timestamp?: string;
  updatedAt?: unknown;
  filename?: string;
  model?: unknown;
  source?: unknown;
  archived?: boolean;
  guardian?: boolean;
  agent?: AgentIdentity | null;
  thread_source?: unknown;
  parent_thread_id?: unknown;
  agent_path?: unknown;
  agent_nickname?: unknown;
  agent_role?: unknown;
}

export type NormalizedSession<T extends SessionIdentity = SessionIdentity> =
  Omit<T, "agent" | "guardian" | "projectCwd"> & {
    agent?: AgentIdentity | null;
    guardian?: boolean;
    projectCwd?: string;
  };

export interface ProjectGroup<T extends SessionIdentity = SessionIdentity> {
  key: string;
  cwd: string;
  name: string;
  sessions: T[];
  latest: number;
}

export type SessionDestination =
  | { source: "aggregate" }
  | {
      source: "jsonl" | "sqlite";
      position: number;
      filterType?: string;
      table?: string;
      page?: number;
      revision?: string | number;
    };
export type OpenSession = (
  sessionId: string,
  destination?: SessionDestination,
) => void;

export interface SessionTab {
  destination?: SessionDestination;
  id: string;
  sessionId: string;
}
export interface SessionTabsState {
  tabs: SessionTab[];
  activeTabId: string | null;
}
export type SessionTabsAction =
  | {
      type: "open";
      id: string;
      sessionId: string;
      destination?: SessionDestination;
    }
  | { type: "activate"; id: string }
  | { type: "close"; id: string };

export interface ConversationTypeOption {
  value: string;
  label: string;
  children?: readonly ConversationTypeOption[];
  fallback?: string;
}
