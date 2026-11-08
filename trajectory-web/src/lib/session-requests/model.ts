export const STALE_SESSION_RESPONSE = Symbol("stale session response");

export type StaleSessionResponse = typeof STALE_SESSION_RESPONSE;
export type SessionQuery = Readonly<Record<string, unknown>>;
export interface SessionViewOptions {
  signal?: AbortSignal;
  priority?: number;
  isCurrent?: () => boolean;
  responseType?: "json" | "text" | "blob";
  operationId?: string;
  tabId?: string | null;
}
export interface RequestReport {
  status?: number;
  outcome: string;
  error_code?: string;
  network_ms?: number;
  server_ms?: number;
  request_id?: string;
}

export interface ActiveViewOptions extends SessionViewOptions {
  priority: number;
  isCurrent(): boolean;
  responseType: "json" | "text" | "blob";
  operationId: string;
}
