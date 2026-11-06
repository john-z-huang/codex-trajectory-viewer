export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogSource = "server" | "http" | "browser";

export interface LogFile {
  id: string;
  date: string;
  source: LogSource;
  instanceId: string;
  segment: number;
  name: string;
  size: number;
  modifiedAt: string;
}

export interface LogEntry {
  line: number;
  raw: string;
  record: Record<string, unknown> | null;
  error: string | null;
  truncated: boolean;
}

export interface LogPage {
  file: LogFile;
  revision: string;
  totalLines: number;
  matchedLines: number;
  entries: LogEntry[];
  hasMore: boolean;
  nextAfterLine: number;
}

export interface LogList {
  files: LogFile[];
  warnings: number;
}

export interface LogFilters {
  level: string;
  source: string;
  q: string;
  operationId: string;
  requestId: string;
}

export type CorrelationFilter = "operationId" | "requestId";
export type PageTarget = { afterLine: number } | { line: number | "last" };

export interface PageOptions {
  filters?: Partial<LogFilters>;
  target?: PageTarget;
  revision?: string;
}

export interface RequestError extends Error {
  code?: unknown;
  status?: number;
}
