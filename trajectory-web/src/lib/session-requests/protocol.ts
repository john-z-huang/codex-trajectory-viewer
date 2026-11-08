import { property } from "../json-fields.ts";
import type { SessionQuery } from "./model.ts";
export function monotonicNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}

export function serverDuration(response: {
  headers?: { get?(name: string): string | null };
}): number | undefined {
  const value = response.headers?.get?.("server-timing") ?? "";
  const match = /(?:^|,)\s*app;dur=(\d+(?:\.\d+)?)(?:;|,|$)/i.exec(value);
  if (!match) return undefined;
  const milliseconds = Number(match[1]);
  return Number.isFinite(milliseconds) && milliseconds >= 0
    ? Math.round(milliseconds)
    : undefined;
}

export function requestErrorCode(reason: unknown, status?: number): string {
  if (status === 409 || property(reason, "code") === "stale_revision")
    return "stale_revision";
  if (property(reason, "name") === "AbortError") return "aborted";
  return "internal_error";
}

export function responseDegraded(value: unknown): boolean {
  const supplement = property(value, "supplement");
  return (
    Array.isArray(supplement) &&
    supplement.some(
      (source: unknown) =>
        property(source, "available") === false ||
        property(source, "status") === "degraded",
    )
  );
}

export class SessionViewError extends Error {
  readonly status: number;
  readonly code: unknown;

  constructor(status: number, code?: unknown, message?: unknown) {
    super(message ? String(message) : `会话读取失败（${status}）`);
    this.name = "SessionViewError";
    this.status = status;
    this.code = code || "request_failed";
  }
}

export function sessionViewUrl(
  sessionId: string,
  params?: SessionQuery | null,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null) search.set(key, String(value));
  }
  return `/api/sessions/${encodeURIComponent(sessionId)}?${search.toString()}`;
}
