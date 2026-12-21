import { createHash } from "node:crypto";
import { isRootSession, type Summary } from "./discovery.js";
import { projectKey } from "./project-scope.js";

interface Project {
  id: string;
  name: string;
  cwd: string;
  rootSessionCount: number;
  sessions: Summary[];
}

function directory(row: Summary) {
  return projectKey(row.cwd?.trim() ?? "");
}

// 与侧栏一致：缺失父级归入未知，冲突和环不推测根目录。
function rootDirectory(
  row: Summary,
  threads: Map<string, Summary>,
  resolved: Map<string, string | undefined>,
) {
  const path = new Set<string>();
  let current: Summary | undefined = row;
  let cwd: string | undefined;
  while (current && !path.has(current.threadId)) {
    if (resolved.has(current.threadId)) {
      cwd = resolved.get(current.threadId);
      break;
    }
    path.add(current.threadId);
    if (!current.parentThreadId || current.agent?.conflict) {
      cwd = directory(current);
      break;
    }
    current = threads.get(current.parentThreadId);
  }
  if (!current) cwd = "";
  for (const id of path) resolved.set(id, cwd);
  return cwd ?? directory(row);
}

function createProject(cwd: string): Project {
  const name = cwd
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1);
  return {
    id: createHash("sha256").update(cwd).digest("base64url"),
    name: name || cwd || "项目未知",
    cwd,
    rootSessionCount: 0,
    sessions: [],
  };
}

export function groupProjects(rows: Summary[]) {
  const threads = new Map(rows.map((row) => [row.threadId, row]));
  const resolved = new Map<string, string | undefined>();
  const groups = new Map<string, Project>();
  // 发现结果已按最近更新时间倒序，首次出现的会话决定项目顺序。
  for (const row of rows) {
    const cwd = rootDirectory(row, threads, resolved);
    const project = groups.get(cwd) ?? createProject(cwd);
    if (isRootSession(row)) project.rootSessionCount++;
    project.sessions.push({ ...row, projectCwd: cwd });
    groups.set(cwd, project);
  }
  return new Map([...groups.values()].map((group) => [group.id, group]));
}
