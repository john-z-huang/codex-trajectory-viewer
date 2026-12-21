import type { Thread } from "@codex-trajectory/codex-app-server-protocol/v2";

// macOS 索引会为 /var、/tmp 和 /etc 返回 /private 前缀。只比较系统别名，不访问工作目录。
export function projectKey(cwd: string) {
  return process.platform === "darwin"
    ? cwd.replace(/^\/private(?=\/(?:var|tmp|etc)(?:\/|$))/, "")
    : cwd;
}

export function projectScope(
  paths: string[] | undefined,
  accept: (thread: Thread) => void,
) {
  if (!paths) return accept;
  const allowed = new Map(paths.map((path) => [projectKey(path), path]));
  return (thread: Thread) => {
    const cwd = thread.cwd && allowed.get(projectKey(thread.cwd));
    if (cwd) accept(cwd === thread.cwd ? thread : { ...thread, cwd });
  };
}
