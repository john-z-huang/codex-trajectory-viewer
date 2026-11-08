import type { IncomingMessage, ServerResponse } from "node:http";
import type { RolloutReaderStore } from "../rollout-reader.js";
import type { AppLogger, LoggerContext } from "../logger.js";
import type { SQLiteSnapshotOptions } from "../sqlite-snapshot.js";
import type { Session } from "../types.js";

export interface SessionApiOptions {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  home: string;
  sqliteHome: string;
  sqliteSnapshotRoot?: string;
  reader: RolloutReaderStore;
  logger?: AppLogger;
  requestContext?: LoggerContext;
}

export interface SessionApiContext extends SessionApiOptions {
  sqliteOptions: SQLiteSnapshotOptions;
  route: string;
}

export interface SessionDetailContext extends SessionApiContext {
  session: Session;
  sessions: Session[];
  historyPage: number;
}

export interface RolloutContext extends SessionDetailContext {
  signal: AbortSignal;
}
