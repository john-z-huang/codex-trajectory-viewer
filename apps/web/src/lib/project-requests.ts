import type { SessionSummaryDto } from "../types/api.ts";
import { property } from "./json-fields.ts";
import { normalizeSessionAgents } from "./session-identity.ts";

async function request(url: string, options: RequestInit, action: string) {
  const response = await fetch(url, { cache: "no-store", ...options });
  if (!response.ok) {
    const body: unknown = await Promise.resolve()
      .then(() => response.json())
      .catch(() => null);
    const message = property(body, "error");
    throw new Error(
      typeof message === "string"
        ? message
        : `${action}失败（${response.status}）`,
    );
  }
  const data: unknown = await response.json();
  return data;
}

export async function pinnedProjects(options: RequestInit) {
  const config = await request(
    "/api/pinned-projects",
    options,
    "置顶项目配置操作",
  );
  const paths = property(config, "pinnedProjects");
  if (
    !Array.isArray(paths) ||
    !paths.every((v: unknown): v is string => typeof v === "string")
  )
    throw new Error("置顶项目配置格式错误");
  return paths;
}

export function savePinnedProjects(paths: string[]) {
  return pinnedProjects({
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pinnedProjects: paths }),
  });
}

export async function projectSessions(signal: AbortSignal, query = "") {
  const suffix = query ? "?" + new URLSearchParams({ q: query }) : "";
  const data = await request(
    "/api/sessions" + suffix,
    { signal },
    "会话列表读取",
  );
  return normalizeSessionAgents<SessionSummaryDto>(data);
}
