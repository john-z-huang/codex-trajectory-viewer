export const LOG_SCHEMA_VERSION = 1;

export const DEFAULT_LOG_LIMITS = Object.freeze({
  maxFileBytes: 10 * 1024 * 1024,
  retentionDays: 14,
  maxTotalBytes: 512 * 1024 * 1024,
  maxQueueEvents: 1000,
  maxQueueBytes: 1024 * 1024,
  closeTimeoutMs: 1500,
});

export type LogSource = "server" | "http" | "browser";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LoggerContext = Partial<
  Pick<
    SafeLogRecord,
    | "operation_id"
    | "request_id"
    | "client_id"
    | "tab_id"
    | "client_time"
    | "client_seq"
    | "event_id"
  >
>;

export type SafeLogRecord = {
  schema_version: number;
  time: string;
  level: LogLevel;
  source: LogSource;
  event: string;
  instance_id: string;
  seq: number;
  operation_id?: string;
  request_id?: string;
  client_id?: string;
  tab_id?: string;
  client_time?: string;
  client_seq?: number;
  event_id?: string;
  [key: string]: unknown;
};

export interface LoggerSink {
  write(record: SafeLogRecord, serialized: string): Promise<void>;
  close?(): Promise<void>;
}

export interface AppLogger {
  emit(
    event: string,
    fields?: Record<string, unknown>,
    context?: LoggerContext,
  ): void;
  acceptBrowserBatch(
    events: unknown[],
  ): Promise<{ accepted: number; duplicate: number; rejected: number }>;
  sourceState(
    database: string,
    state: "available" | "missing" | "degraded" | "error",
    code?: string,
  ): void;
  status(): {
    healthy: boolean;
    queued: number;
    dropped: number;
    lastErrorCode: string | null;
  };
  close(timeoutMs?: number): Promise<void>;
}

export type AppLoggerOptions = {
  sink: LoggerSink;
  minLevel?: LogLevel;
  clock?: () => Date;
  instanceId?: string;
  maxQueueEvents?: number;
  maxQueueBytes?: number;
  closeTimeoutMs?: number;
  stderr?: (message: string) => void;
  monotonicNow?: () => number;
};

export type FileLogOptions = {
  minLevel?: LogLevel;
  root?: string;
  home?: string;
  sqliteHome?: string;
  clock?: () => Date;
  limits?: Partial<typeof DEFAULT_LOG_LIMITS>;
  instanceId?: string;
  lockWaitMs?: number;
};
