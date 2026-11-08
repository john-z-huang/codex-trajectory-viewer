/** 只在配置的会话目录中发现轨迹；文件读取和摘要投影各自维护。 */
import { realpath } from "node:fs/promises";
import path from "node:path";
import { collectRollouts, countSkip } from "./session-discovery/files.js";
import { readDiscoveredSession } from "./session-discovery/head.js";
import type { Session } from "./types.js";
import type { AppLogger, LoggerContext } from "./logger.js";
export { mergeThreadSummary } from "./session-discovery/summary.js";

export async function discoverSessions(
  home: string,
  logger?: AppLogger,
  context?: LoggerContext,
): Promise<Session[]> {
  const root = await realpath(home).catch(() => path.resolve(home));
  const collected = await collectRollouts(root);
  const sessions: Session[] = [];
  let filesSkipped = 0;
  for (const file of collected.files) {
    try {
      const session = await readDiscoveredSession(root, file);
      if (session) sessions.push(session);
      else {
        filesSkipped += 1;
        collected.skipped.unsafe_count += 1;
      }
    } catch (error) {
      filesSkipped += 1;
      countSkip(collected.skipped, error);
    }
  }
  sessions.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  logger?.emit(
    "discovery_complete",
    {
      sessions: sessions.length,
      dirs_skipped: collected.dirsSkipped,
      files_skipped: filesSkipped,
      ...collected.skipped,
    },
    context,
  );
  return sessions;
}
