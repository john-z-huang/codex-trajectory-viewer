import type { BrowserEventName } from "./policy.ts";

export interface BrowserLogFields {
  [field: string]: unknown;
}
export interface BrowserLogContext {
  operation_id?: unknown;
  request_id?: unknown;
  tab_id?: unknown;
}
export interface BrowserLoggerStatus {
  queued: number;
  queuedBytes: number;
  dropped: number;
  inFlight: boolean;
  enabled: boolean;
  disposed: boolean;
}
export interface BrowserLogger {
  log(
    eventName: BrowserEventName,
    fields?: BrowserLogFields,
    context?: BrowserLogContext,
  ): boolean;
  flush(options?: { keepalive?: boolean }): Promise<boolean>;
  flushOnPageHide(): boolean;
  close(): Promise<boolean>;
  enable(): boolean;
  status(): BrowserLoggerStatus;
  readonly clientId: string;
}
export type TimerHandle = ReturnType<typeof globalThis.setTimeout>;
export interface AcknowledgementResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}
export interface BrowserLoggerOptions {
  fetchImpl?: (
    url: string,
    options: RequestInit,
  ) => Promise<AcknowledgementResponse>;
  sendBeacon?: (url: string, body: Blob) => boolean;
  clock?: () => Date;
  setTimer?: (callback: () => void, delay: number) => TimerHandle;
  clearTimer?: (timer: TimerHandle) => void;
  AbortControllerImpl?: typeof AbortController;
  requestTimeoutMs?: number;
  enabled?: boolean;
}
export interface BrowserEvent {
  event: BrowserEventName;
  event_id: string;
  client_id: string;
  client_time: string;
  client_seq: number;
  [field: string]: string | number;
}
export interface LogBatch {
  events: BrowserEvent[];
  body: string;
}
