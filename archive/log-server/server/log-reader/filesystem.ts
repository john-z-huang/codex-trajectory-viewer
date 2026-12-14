import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { LogReadError } from "./errors.js";
import type { RootContext } from "./model.js";

export function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

export async function realRoot(logRoot: string): Promise<RootContext> {
  if (
    typeof logRoot !== "string" ||
    logRoot.length === 0 ||
    !path.isAbsolute(logRoot)
  ) {
    throw new LogReadError(
      503,
      "log_root_unavailable",
      "The configured log root is unavailable.",
    );
  }
  try {
    const canonical = await realpath(logRoot);
    const stats = await lstat(canonical, { bigint: true });
    if (!stats.isDirectory() || stats.isSymbolicLink())
      throw new Error("not a directory");
    return { path: canonical, dev: String(stats.dev), ino: String(stats.ino) };
  } catch {
    throw new LogReadError(
      503,
      "log_root_unavailable",
      "The configured log root is unavailable.",
    );
  }
}

export async function checkRootStillMatches(root: RootContext): Promise<void> {
  try {
    const currentPath = await realpath(root.path);
    const current = await lstat(currentPath, { bigint: true });
    if (
      currentPath !== root.path ||
      !current.isDirectory() ||
      String(current.dev) !== root.dev ||
      String(current.ino) !== root.ino
    ) {
      throw new Error("root changed");
    }
  } catch {
    throw new LogReadError(
      409,
      "stale_revision",
      "The log root changed while it was being read.",
    );
  }
}

export async function safeDirectory(
  root: RootContext,
  date: string,
): Promise<{ path: string; dev: string; ino: string } | null> {
  const candidate = path.join(root.path, date);
  try {
    const info = await lstat(candidate, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink()) return null;
    const canonical = await realpath(candidate);
    if (canonical !== candidate || !isWithin(root.path, canonical)) return null;
    return { path: canonical, dev: String(info.dev), ino: String(info.ino) };
  } catch {
    return null;
  }
}

export function sameIdentity(
  a: { dev: bigint; ino: bigint },
  b: { dev: bigint; ino: bigint },
): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}
