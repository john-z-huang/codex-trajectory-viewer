/** 只在配置的会话目录中发现轨迹；文件读取和摘要投影各自维护。 */
import { realpath } from "node:fs/promises";
import path from "node:path";
import { collectRollouts } from "./session-discovery/files.js";
import { readDiscoveredSession } from "./session-discovery/head.js";
import type { Session } from "./types.js";
export { mergeThreadSummary } from "./session-discovery/summary.js";

export async function discoverSessions(home: string): Promise<Session[]> {
  const root = await realpath(home).catch(() => path.resolve(home));
  const files = await collectRollouts(root);
  const sessions: Session[] = [];
  for (const file of files) {
    // 单个文件在扫描期间消失或不可读时，继续展示其他可用会话。
    const session = await readDiscoveredSession(root, file).catch(() => null);
    if (session) sessions.push(session);
  }
  return sessions.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}
