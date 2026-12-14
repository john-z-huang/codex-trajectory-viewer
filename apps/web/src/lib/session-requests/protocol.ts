import type { SessionQuery } from "./model.ts";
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
