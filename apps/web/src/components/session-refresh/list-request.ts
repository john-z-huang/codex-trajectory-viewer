import { pinnedProjects, projectSessions } from "../../lib/project-requests.ts";
import { property } from "../../lib/json-fields.ts";
import type { SessionListItem } from "../../types/api.ts";
interface Receiver {
  isCurrent(): boolean;
  setSessions(items: SessionListItem[]): void;
  setPinnedProjects(paths: string[]): void;
  setError(message: string): void;
}
export async function readSessionList(
  signal: AbortSignal,
  receiver: Receiver,
): Promise<void> {
  try {
    const paths = await pinnedProjects({ signal });
    if (!receiver.isCurrent()) return;
    receiver.setPinnedProjects(paths);
    const rows = paths.length ? await projectSessions(signal) : [];
    if (receiver.isCurrent()) receiver.setSessions(rows);
  } catch (reason) {
    if (!receiver.isCurrent() || property(reason, "name") === "AbortError")
      return;
    const message = property(reason, "message");
    receiver.setError(
      typeof message === "string" && message ? message : "会话列表读取失败",
    );
  }
}
