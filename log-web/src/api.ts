import type { PageOptions, RequestError } from "./types.ts";

interface ReadOptions { signal?: AbortSignal }
interface ErrorPayload { error?: string; code?: unknown }

export async function readJson<Response>(url: string, { signal }: ReadOptions = {}): Promise<Response> {
  const response = await fetch(url, { signal });
  const data: unknown = await response.json();
  if (!response.ok) {
    const payload = data as ErrorPayload;
    const error: RequestError = new Error(payload.error || "读取日志失败");
    error.code = payload.code;
    error.status = response.status;
    throw error;
  }
  return data as Response;
}

export function toRequestError(failure: unknown): RequestError {
  return failure as RequestError;
}

export function pageUrl(id: string, { filters = {}, target, revision = "" }: PageOptions = {}): string {
  const query = new URLSearchParams({ limit: "100" });
  for (const [key, value] of Object.entries({ ...filters, ...target, revision })) {
    if (value !== "" && value !== undefined && value !== null) query.set(key, String(value));
  }
  return "/api/logs/" + encodeURIComponent(id) + "?" + query;
}

export function downloadUrl(id: string, revision: string): string {
  return "/api/logs/" + encodeURIComponent(id) + "/download?" + new URLSearchParams({ revision });
}

export function formatBytes(value: number): string {
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KiB";
  return (value / (1024 * 1024)).toFixed(1) + " MiB";
}
