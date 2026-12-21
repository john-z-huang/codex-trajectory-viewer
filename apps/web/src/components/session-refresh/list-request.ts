import { normalizeSessionAgents } from "../../lib/session-identity.ts";
import { property } from "../../lib/json-fields.ts";
import type { SessionSummaryDto, SessionListItem } from "../../types/api.ts";
interface Receiver {
  isCurrent(): boolean;
  setSessions(items: SessionListItem[]): void;
  setError(message: string): void;
}
export async function readSessionList(
  signal: AbortSignal,
  receiver: Receiver,
): Promise<void> {
  try {
    const response = await fetch("/api/sessions", {
      cache: "no-store",
      signal,
    });
    if (!receiver.isCurrent()) return;
    if (!response.ok) {
      const message = property(
        await Promise.resolve()
          .then(() => response.json())
          .catch(() => null),
        "error",
      );
      if (typeof message === "string") throw new Error(message);
      throw new Error(`会话列表读取失败（${response.status}）`);
    }
    const payload: unknown = await response.json();
    if (receiver.isCurrent())
      receiver.setSessions(normalizeSessionAgents<SessionSummaryDto>(payload));
  } catch (reason) {
    if (!receiver.isCurrent() || property(reason, "name") === "AbortError")
      return;
    const message = property(reason, "message");
    receiver.setError(
      typeof message === "string" && message ? message : "会话列表读取失败",
    );
  }
}
