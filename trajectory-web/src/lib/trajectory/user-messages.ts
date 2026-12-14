import { withoutSetupBlocks } from "@codex-trajectory/rollout-preview/source";
import type { EvidenceEvent } from "./types.ts";

function candidate(event: EvidenceEvent) {
  return (
    event.kind === "user" &&
    !event.facts.identityConflict &&
    (event.facts.taggedUserMessage || event.facts.type === "user_message") &&
    typeof event.entry.text === "string" &&
    !!event.entry.text.trim()
  );
}

function adjacent(previous: EvidenceEvent, next: EvidenceEvent) {
  return (
    previous.threadId === next.threadId &&
    previous.locator.revision === next.locator.revision &&
    previous.locator.position + 1 === next.locator.position
  );
}

// 一轮可以包含上下文和追加指令。只关联能一一核对的事件和响应，保留两处原文。
function uniquePair(block: EvidenceEvent[], activeTurnId?: string | null) {
  const ids = new Set(block.map((event) => event.turnId).filter(Boolean));
  if (ids.size !== 1) return;
  const requests = block.filter((event) => event.facts.type === "user_message");
  if (requests.length !== 1) return;
  const request = requests[0];
  if (!request.turnId && activeTurnId && !ids.has(activeTurnId)) return;
  const copies = block.filter(
    (event) =>
      event.facts.taggedUserMessage && event.entry.text === request.entry.text,
  );
  if (copies.length !== 1) return;
  return { request, copy: copies[0] };
}

function align(block: EvidenceEvent[], activeTurnId?: string | null) {
  const pair = uniquePair(block, activeTurnId);
  if (!pair) return;
  const { request, copy } = pair;
  const id = request.facts.itemId ?? copy.facts.itemId;
  if (copy.facts.itemId && copy.facts.itemId !== id) return;
  request.turnId = copy.turnId;
  request.userProjectionKey = id ?? copy.id;
  copy.userProjectionKey = request.userProjectionKey;
  for (const event of block) {
    if (
      event !== copy &&
      event !== request &&
      !withoutSetupBlocks(String(event.entry.text))
    )
      event.kind = "context";
  }
}

// 只前看连续的用户记录，返回下一段起点。归属以调用方已解析的轮次边界为准。
export function alignUserMessages(
  events: EvidenceEvent[],
  start: number,
  activeTurnId?: string | null,
) {
  let end = start + 1;
  if (!candidate(events[start])) return end;
  while (
    end < events.length &&
    candidate(events[end]) &&
    adjacent(events[end - 1], events[end])
  )
    end++;
  if (end > start + 1) align(events.slice(start, end), activeTurnId);
  return end;
}
