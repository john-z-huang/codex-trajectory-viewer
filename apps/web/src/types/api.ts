import type {
  AgentIdentity,
  NormalizedSession,
  SessionIdentity,
} from "./session.ts";

/** Public JSON fields, independent of the server's discovery/filesystem model. */
export interface AgentMetadataDto extends AgentIdentity {
  nickname: string | null;
  role: string | null;
}

export interface SessionSummaryDto extends SessionIdentity {
  id: string;
  sessionId: string;
  threadId?: string;
  archived: boolean;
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

export interface RolloutMetadataDto {
  revision: string;
  continuation?: { revision: string; recheckLastLine: boolean };
  totalLines: number;
  startLine: number;
  endLine: number;
  pageSize: number;
  totalBytes: number;
  indexStride: number;
  indexBytes: number;
  summaryComplete: boolean;
  warnings?: string[];
  summaryWarning?: string | null;
}
export interface WindowRolloutMetadataDto extends RolloutMetadataDto {
  warnings: string[];
}
export interface PageRolloutMetadataDto extends RolloutMetadataDto {
  summaryWarning: string | null;
}

export interface RolloutLineDto {
  lineNumber: number;
  byteLength: number;
  raw?: string;
  oversized: boolean;
}
export interface RolloutPageDto {
  rollout: PageRolloutMetadataDto;
  lines: RolloutLineDto[];
}
export interface RolloutRawChunkDto {
  revision: string;
  lineNumber: number;
  byteLength: number;
  offset: number;
  nextOffset: number;
  done: boolean;
  raw: string;
}
export interface RolloutSearchDto {
  revision: string;
  lineNumber: number | null;
}
export interface HistorySearchDto {
  rowIndex: number | null;
  page: number | null;
  totalRows: number;
}
export interface SqlitePaginationDto {
  page: number;
  pageSize: number;
  totalRows: number;
  hasMore: boolean;
}
export interface SqliteTableDto {
  table: string;
  available: boolean;
  rows: Record<string, unknown>[];
  turnMessages?: {
    firstUserItem: Record<string, unknown> | null;
    finalAgentItem: Record<string, unknown> | null;
  }[];
  reason?: string;
  pagination?: SqlitePaginationDto;
}
export interface SqliteSourceDto {
  childThreadIds?: string[];
  database: string;
  available: boolean;
  tables: SqliteTableDto[];
  error?: string;
  search?: HistorySearchDto;
  status?: unknown;
}
export type SubagentDto =
  | (SessionSummaryDto & {
      threadId: string;
      activityStatus: string | null;
      available: true;
      reason: null;
    })
  | {
      threadId: string;
      agent: AgentMetadataDto | null;
      activityStatus: string | null;
      available: false;
      reason: string | null;
    };

export interface AgentHistoryGrant {
  threadId: string;
  token: string;
}
export interface TreeHistoryPrefix {
  source: SessionSummaryDto;
  rollout: RolloutMetadataDto;
  lineLimit: number;
  endByteOffset: number;
}
export interface SessionMetadataDto extends SessionSummaryDto {
  treeHistory?: { prefixes: TreeHistoryPrefix[]; warning?: string };
  agentHistory?: AgentHistoryGrant[];
  supplement: SqliteSourceDto[];
  subagents: SubagentDto[];
  supplementRevision?: string;
}
export interface SessionWindowDto extends SessionMetadataDto {
  supplementRevision: string;
  rollout: WindowRolloutMetadataDto;
  lines: RolloutLineDto[];
}
export interface SessionDetailDto extends SessionMetadataDto {
  contents: string;
}
export interface SessionHistoryDto {
  agentHistory?: AgentHistoryGrant[];
  threadId?: string;
  supplementRevision?: string;
  supplement: SqliteSourceDto[];
  historyOnly?: true;
}
export interface ApiErrorDto {
  error?: string;
  message?: string;
  code?: string;
}

export type SessionViewParams =
  | { view: "window"; line?: number; previousRevision?: string }
  | { view: "page"; revision: string; line: number; exact?: 1 }
  | {
      view: "raw";
      revision: string | number | undefined;
      line: number;
      offset?: number;
    }
  | { view: "download"; revision: string | number | undefined; line: number }
  | { view: "search"; revision: string; q: string; afterLine?: number }
  | {
      view: "history";
      historyPage?: number;
      supplementRevision?: string;
      agentToken?: string;
    }
  | {
      view: "history-search";
      q: string;
      afterIndex?: number;
      supplementRevision: string;
    };

export interface SessionViewResponses {
  window: SessionWindowDto;
  page: RolloutPageDto;
  raw: RolloutRawChunkDto;
  search: RolloutSearchDto;
  history: SessionHistoryDto;
  "history-search": HistorySearchDto;
}
