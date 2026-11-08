import type { FileHandle } from "node:fs/promises";
import type {
  LogEntry,
  LogLevel,
  LogSource,
  LogFileDescriptor,
} from "../types.js";

export interface RootContext {
  path: string;
  dev: string;
  ino: string;
}

export interface OpenSnapshot {
  handle: FileHandle;
  size: number;
  mtime: string;
  dev: string;
  ino: string;
  nlink: number;
}

export interface Filters {
  level?: LogLevel;
  source?: LogSource;
  q?: string;
  operationId?: string;
  requestId?: string;
}

export interface PageSelection {
  limit: number;
  afterLine: number;
  lastPage: boolean;
}

export interface ScannedFile {
  totalLines: number;
  wholeHash: string;
  prefixHash: string;
  matchedLines: number;
  entries: LogEntry[];
  hasMore: boolean;
  nextAfterLine: number;
}

export interface SearchState {
  needle: Buffer | null;
  tail: Buffer;
  matched: boolean;
}

export interface LogReadContext {
  root: RootContext;
  file: LogFileDescriptor;
  opened: OpenSnapshot;
}
