import { realpath, lstat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export interface Roots {
  home: string;
  sqliteHome: string;
}
export class SourceError extends Error {}
async function indexPath(root: string, id: string) {
  const file = path.join(await realpath(root), "state_5.sqlite");
  if (!(await lstat(file)).isFile()) throw new SourceError("索引路径不安全");
  // 不打开活动 WAL 或回滚日志，避免生成共享内存文件或使用旧索引。
  for (const suffix of ["-wal", "-journal"]) {
    const info = await lstat(file + suffix).catch(
      (e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
        return null;
      },
    );
    if (info) throw new SourceError("索引有活动日志，无法安全定位");
  }
  const { DatabaseSync } = await import("node:sqlite");
  const uri = pathToFileURL(file);
  uri.search = "?mode=ro&immutable=1";
  const db = new DatabaseSync(uri.href, { readOnly: true });
  try {
    const row = db
      .prepare("SELECT rollout_path FROM threads WHERE id = ? LIMIT 1")
      .get(id);
    if (typeof row?.rollout_path !== "string")
      throw new SourceError("索引中没有当前线程");
    return row.rollout_path;
  } finally {
    db.close();
  }
}
export async function locate(
  roots: Roots,
  id: string,
  provided: string | null,
) {
  const home = await realpath(roots.home);
  const candidate =
    provided ||
    (await indexPath(roots.sqliteHome, id).catch((error: unknown) => {
      if (error instanceof SourceError) throw error;
      throw new SourceError("无法读取本地线程索引");
    }));
  const supplied = path.resolve(roots.home, candidate);
  const file = supplied.startsWith(path.resolve(roots.home) + path.sep)
    ? path.resolve(home, path.relative(roots.home, supplied))
    : supplied;
  return resolveRollout(home, file);
}
async function resolveRollout(home: string, candidate: string) {
  const plain = candidate.replace(/\.jsonl\.zst$/, ".jsonl");
  if (
    !/^(sessions|archived_sessions)\/.+\.jsonl$/.test(
      path.relative(home, plain),
    ) ||
    (await realpath(path.dirname(plain))) !== path.dirname(plain)
  )
    throw new SourceError("历史文件不在允许的目录或格式不受支持");
  const primary = await lstat(plain).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  const file = primary ? plain : plain + ".zst";
  const info = primary ?? (await lstat(file));
  if (!info.isFile() || info.nlink !== 1 || (await realpath(file)) !== file)
    throw new SourceError("历史路径不是独立文件");
  return file;
}
