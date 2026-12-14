// Adapted from T3 Code AgentSessionScanner.ts, finishCodexTurn (MIT, see public/third-party).
import { withoutSetupBlocks } from "@codex-trajectory/rollout-preview/source";
import type { EvidenceEvent } from "./types.ts";

function message(event: EvidenceEvent) {
  return (
    event.kind === "user" &&
    typeof event.entry.text === "string" &&
    !!event.entry.text.trim() &&
    !event.facts.identityConflict
  );
}

// Allow metadata between the two representations but never bridge missing lines,
// another turn, another thread, or an intervening assistant/tool response.
function continues(previous: EvidenceEvent, next: EvidenceEvent) {
  if (
    previous.threadId !== next.threadId ||
    previous.locator.revision !== next.locator.revision ||
    previous.locator.position + 1 !== next.locator.position
  )
    return false;
  return (
    message(next) ||
    (!next.facts.identityConflict &&
      ["turn_context", "token_count", "token_usage_record"].includes(
        next.facts.type,
      ))
  );
}

function text(event: EvidenceEvent) {
  return String(event.entry.text).trim();
}

function pair(request: EvidenceEvent, copy: EvidenceEvent) {
  const id = request.facts.itemId ?? copy.facts.itemId;
  if (copy.facts.itemId && copy.facts.itemId !== id) return false;
  request.turnId = copy.turnId;
  request.userProjectionKey = id ?? copy.id;
  copy.userProjectionKey = request.userProjectionKey;
  return true;
}

function uniqueTexts(events: EvidenceEvent[]) {
  const index = new Map<string, EvidenceEvent | null>();
  for (const event of events) {
    const key = text(event);
    index.set(key, index.has(key) ? null : event);
  }
  return index;
}

function classifyContext(
  tagged: EvidenceEvent[],
  canonicalTurnIds: Set<string>,
) {
  for (const event of tagged) {
    if (
      event.turnId &&
      canonicalTurnIds.has(event.turnId) &&
      !event.userProjectionKey &&
      !withoutSetupBlocks(text(event))
    )
      event.kind = "context";
  }
}

function finishCodexTurn(block: EvidenceEvent[], activeTurnId?: string | null) {
  const ids = new Set(block.map((e) => e.turnId).filter(Boolean));
  if (ids.size !== 1) return;
  const canonical = uniqueTexts(
    block.filter((e) => e.facts.type === "user_message"),
  );
  const tagged = block.filter((e) => e.facts.taggedUserMessage);
  const copies = uniqueTexts(tagged);
  const canonicalTurnIds = new Set<string>();
  for (const [key, request] of canonical) {
    const copy = copies.get(key);
    if (!request || !copy?.turnId) continue;
    if ((request.turnId ?? activeTurnId ?? copy.turnId) !== copy.turnId)
      continue;
    if (pair(request, copy)) canonicalTurnIds.add(copy.turnId);
  }
  classifyContext(tagged, canonicalTurnIds);
}

export function alignUserMessages(
  events: EvidenceEvent[],
  start: number,
  activeTurnId?: string | null,
) {
  let end = start + 1;
  if (!message(events[start])) return end;
  while (end < events.length && continues(events[end - 1], events[end])) end++;
  if (end > start + 1) finishCodexTurn(events.slice(start, end), activeTurnId);
  return end;
}
