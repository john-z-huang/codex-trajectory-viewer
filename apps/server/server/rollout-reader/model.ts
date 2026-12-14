import type { FileHandle } from "node:fs/promises";
import type { SubagentActivity } from "../types.js";

export interface RolloutLineRecord {
  lineNumber: number;
  byteLength: number;
  raw?: string;
  oversized: boolean;
}

export interface RolloutMetadata {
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
  summaryWarning: string | null;
}

export interface RolloutScanRequest {
  filePath: string;
  revision: string;
  window: { firstLine: number; limit: number };
  query?: string;
  signal?: AbortSignal;
}

export interface RolloutScanVisit {
  line: RolloutLineRecord;
  matches: boolean;
  metadata: RolloutMetadata;
  scanned: number;
}

export interface RolloutScanResult {
  rollout: RolloutMetadata;
  scanned: number;
  nextLine: number | null;
  scanLimited: boolean;
}

export type RolloutScanAction = "continue" | "stop" | "defer";

export type RolloutScanVisitor = (state: RolloutScanVisit) => RolloutScanAction;

export interface RolloutPageData {
  rollout: RolloutMetadata;
  lines: RolloutLineRecord[];
}

export interface RolloutRawChunk {
  revision: string;
  lineNumber: number;
  byteLength: number;
  offset: number;
  nextOffset: number;
  done: boolean;
  raw: string;
}

export interface RolloutReaderDiagnostics {
  cachedFiles: number;
  logicalBytes: number;
  builds: number;
  evictions: number;
  activeBuilds: number;
  maxConcurrentBuilds: number;
  queuedBuilds: number;
}

export interface Checkpoint {
  lineNumber: number;
  byteOffset: number;
}

export interface LineSpan {
  startOffset: number;
  byteLength: number;
}

export interface RolloutIndex {
  filePath: string;
  identity: string;
  digest: string;
  revision: string;
  totalLines: number;
  totalBytes: number;
  stride: number;
  checkpoints: Checkpoint[];
  spans: Map<number, LineSpan>;
  activities: Map<string, SubagentActivity>;
  activityBytes: number;
  summaryComplete: boolean;
  logicalBytes: number;
}

export interface OpenedFile {
  handle: FileHandle;
  filePath: string;
  rootPath: string;
  revision: string;
  size: number;
  identity: string;
  digest?: string;
  previousRevision?: string;
  continuation?: RolloutMetadata["continuation"];
}

export interface ReadRequest {
  filePath: string;
  revision?: string;
  previousRevision?: string;
  signal?: AbortSignal;
}
export interface IndexedRead {
  opened: OpenedFile;
  index: RolloutIndex;
  signal?: AbortSignal;
  cacheSpan(line: number, span: LineSpan): void;
}
