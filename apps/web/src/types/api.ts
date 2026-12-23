import type {
  AgentIdentity,
  NormalizedSession,
  SessionIdentity,
} from "./session.ts";

export interface ProjectDto {
  id: string;
  name: string;
  cwd: string;
  sessionCount: number;
  rootSessionCount: number;
}

/** Public JSON fields, independent of the server's discovery/filesystem model. */
export interface AgentMetadataDto extends AgentIdentity {
  nickname: string | null;
  role: string | null;
}

export interface SessionSummaryDto extends SessionIdentity {
  id: string;
  sessionId: string;
  threadId?: string;
  treeId?: string;
  archived: boolean | null;
  preview: string;
  cwd: string;
  timestamp: string;
  filename: string;
  title: string;
  model: unknown;
  tokens_used: unknown;
  source: unknown;
  agent: AgentMetadataDto | null;
  guardian: boolean;
  updatedAt: unknown;
}
export type SessionListItem = NormalizedSession<SessionSummaryDto>;

export interface Activity {
  id: string;
  type: string;
  startedAtMs?: number | null;
  completedAtMs?: number | null;
  [key: string]: unknown;
}
export interface HistoryTurn {
  id: string;
  clientTurnId?: string | null;
  rootTurnId?: string | null;
  itemsView?: string;
  status: string;
  items: Activity[];
  itemTimes?: Record<
    string,
    { startedAtMs: number | null; completedAtMs: number | null }
  >;
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
  error?: unknown;
}
export interface HistoryPage {
  summary: SessionSummaryDto;
  relationsIncomplete?: boolean;
  relatedSessions?: SessionSummaryDto[];
  thread: {
    id: string;
    historyMode: string;
    parentThreadId?: string | null;
    forkedFromId?: string | null;
    status: { type: string };
  };
  goal?: {
    threadId: string;
    objective: string;
    status: string;
    tokenBudget: number | null;
    tokensUsed: number;
    timeUsedSeconds: number;
    createdAt: number;
    updatedAt: number;
  } | null;
  attachments?: {
    id: string;
    attachmentType: string;
    identityKey: string;
    payload: unknown;
    createdAt: number;
  }[];
  turns: HistoryTurn[];
  nextCursor: string | null;
  itemsRevision: string | null;
}
