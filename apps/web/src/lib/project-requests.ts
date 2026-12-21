import type { ProjectDto, SessionSummaryDto } from "../types/api.ts";
import { isRecord, property } from "./json-fields.ts";
import { normalizeSessionAgents } from "./session-identity.ts";
import {
  projectSessionsByRoot,
  resolveSessionParents,
} from "./session-parent-relations.ts";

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

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isProject(value: unknown): value is ProjectDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    /^[\w-]+$/.test(value.id) &&
    typeof value.name === "string" &&
    typeof value.cwd === "string" &&
    isCount(value.sessionCount) &&
    isCount(value.rootSessionCount) &&
    value.rootSessionCount <= value.sessionCount
  );
}

export async function localProjects(signal: AbortSignal) {
  const data = await request("/api/projects", { signal }, "项目列表读取");
  if (!Array.isArray(data) || !data.every(isProject))
    throw new Error("项目列表格式错误");
  return data;
}

async function readSessions(url: string, signal: AbortSignal) {
  const data = await request(url, { signal }, "会话列表读取");
  const sessions = normalizeSessionAgents<SessionSummaryDto>(data);
  // 标签缓存和侧栏按同一个根项目保留会话，子代理自身的 cwd 仍供详情展示。
  return projectSessionsByRoot(sessions, resolveSessionParents(sessions));
}

export function projectSessions(signal: AbortSignal, query = "") {
  const suffix = query ? "?" + new URLSearchParams({ q: query }) : "";
  return readSessions("/api/sessions" + suffix, signal);
}

export function sessionsByProject(id: string, signal: AbortSignal) {
  return readSessions(
    `/api/projects/${encodeURIComponent(id)}/sessions`,
    signal,
  );
}
