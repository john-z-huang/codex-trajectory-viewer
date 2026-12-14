export const ALLOWED_SQLITE_DATABASES = Object.freeze([
  "state_5.sqlite",
  "thread_history_1.sqlite",
  "goals_1.sqlite",
] as const);

export const SNAPSHOT_NAMESPACE = "codex-trajectory-viewer-sqlite-snapshots";
export const DEFAULT_MAX_ATTEMPTS = 3;
export const MAX_CONCURRENT_SNAPSHOTS = 2;
export const MAX_QUEUED_SNAPSHOTS = 8;

export interface SQLiteSnapshotOptions {
  /** Effective CODEX_HOME selected by createAppServer. */
  codexHome: string;
  /** Effective CODEX_SQLITE_HOME selected by createAppServer. */
  sqliteHome: string;
  /** Existing temporary parent. Defaults to os.tmpdir(). */
  tempRoot?: string;
  /** Optional test override for the default log root protected by the helper. */
  defaultLogRoot?: string;
  /** Additional configured roots that must not overlap the private namespace. */
  additionalProtectedRoots?: Array<string | undefined>;
  /** Test control; production retries are capped at four attempts. */
  maxAttempts?: number;
}

export interface SQLiteSourceIdentity {
  dev: string;
  ino: string;
  token: string;
}

export interface FileFingerprint {
  dev: string;
  ino: string;
  size: string;
  mtimeNs: string;
  ctimeNs: string;
  mode: string;
  nlink: string;
}

export interface SourceFingerprint {
  main: FileFingerprint;
  wal: FileFingerprint | null;
  journal: FileFingerprint | null;
}

export type SnapshotRead<T> = (
  file: string,
  identity: SQLiteSourceIdentity,
) => T | Promise<T>;
export interface SnapshotSource {
  filename: string;
  sourceRoot: string;
  namespace: string;
}
