// Ported from T3 Code CodexAdapterV2.ts (ed917ee4b86d), MIT, see public/third-party.
import {
  buildTrajectory,
  type EvidenceInput,
  type EvidenceEvent,
} from "../trajectory/index.ts";
import { isCommandExecution } from "../trajectory/commands.ts";

const CODEX_PROVIDER = "codex" as const;
const BACKGROUND_COMMAND_DETAIL_COMMAND_MAX_LENGTH = 200;
const BACKGROUND_COMMAND_DETAIL_OUTPUT_TAIL_MAX_LENGTH = 1_000;

export function codexBackgroundCommandDetail(item: {
  readonly command: string;
  readonly exitCode?: number | null | undefined;
  readonly aggregatedOutput?: string | null | undefined;
}): string {
  // Codex rejects a turn/start with a lone surrogate and never answers it, so cut on code points.
  let commandEnd = BACKGROUND_COMMAND_DETAIL_COMMAND_MAX_LENGTH;
  const finalCommandUnit = item.command.charCodeAt(commandEnd - 1);
  if (finalCommandUnit >= 0xd800 && finalCommandUnit <= 0xdbff) commandEnd -= 1;
  const command =
    item.command.length > BACKGROUND_COMMAND_DETAIL_COMMAND_MAX_LENGTH
      ? `${item.command.slice(0, commandEnd)}...`
      : item.command;
  const exit = item.exitCode == null ? "" : ` (exit ${item.exitCode})`;
  const output = (item.aggregatedOutput ?? "").trimEnd();
  let outputStart =
    output.length - BACKGROUND_COMMAND_DETAIL_OUTPUT_TAIL_MAX_LENGTH;
  const firstOutputUnit = output.charCodeAt(outputStart);
  if (firstOutputUnit >= 0xdc00 && firstOutputUnit <= 0xdfff) outputStart += 1;
  const outputTail =
    outputStart > 0 ? `...${output.slice(outputStart)}` : output;
  const header = `后台命令已结束${exit} · ${command}`;
  return outputTail.length === 0
    ? header
    : `${header}\n\n输出末尾\n${outputTail}`;
}
export function codexNativeItemRef(nativeItemId: string) {
  return {
    driver: CODEX_PROVIDER,
    nativeId: nativeItemId,
    strength: "strong" as const,
  };
}

function key(event: EvidenceEvent) {
  const { callId, itemId } = event.facts;
  const id = callId ?? itemId;
  return id && JSON.stringify([event.threadId, event.locator.revision, id]);
}

function commandStart(event: EvidenceEvent) {
  const { type, itemType, name } = event.facts;
  return (
    type === "exec_command_begin" ||
    (type === "function_call" &&
      (name === "exec_command" || name === "functions.exec_command")) ||
    (type === "item_started" && isCommandExecution(itemType))
  );
}

function commandOutput(event: EvidenceEvent) {
  const { type, itemType } = event.facts;
  return (
    [
      "exec_command_end",
      "exec_command_output_delta",
      "function_call_output",
    ].includes(type) ||
    (type === "item_completed" && isCommandExecution(itemType))
  );
}

function activeTurn(event: EvidenceEvent, previous: string | null) {
  if (event.boundary === "start" || event.facts.type === "turn_context")
    return event.turnId;
  if (event.boundary === "end" || event.boundary === "interrupt") return null;
  return previous;
}

// T3 activeTurns + settledTurns. A rollout can contain the result before the
// matching begin, so collect all unambiguous owners before routing output.
function commandOwners(events: EvidenceEvent[]) {
  const owners = new Map<string, string | null>();
  let current: string | null = null;
  let previous: EvidenceEvent | undefined;
  for (const event of events) {
    if (!contiguous(event, previous)) current = null;
    previous = event;
    if (event.facts.identityConflict) continue;
    current = activeTurn(event, current);
    const id = key(event);
    if (!id || !commandStart(event)) continue;
    const owner = event.turnId ?? current;
    if (owner)
      owners.set(id, owners.has(id) && owners.get(id) !== owner ? null : owner);
  }
  return owners;
}

function contiguous(event: EvidenceEvent, previous?: EvidenceEvent) {
  return (
    previous &&
    previous.threadId === event.threadId &&
    previous.locator.revision === event.locator.revision &&
    event.locator.position === previous.locator.position + 1
  );
}

function prepareItem(event: EvidenceEvent) {
  const { messageRole, type } = event.facts;
  if (messageRole === "developer" || messageRole === "system") {
    event.kind = "context";
    const title = messageRole === "developer" ? "开发者指令" : "系统指令";
    event.entry = { ...event.entry, kind: "event", title, markdown: false };
  }
  if (type === "web_search_call") event.kind = "tool";
}

export function prepareCodexEvents(events: EvidenceEvent[]) {
  const settledTurns = commandOwners(events);
  for (const event of events) {
    prepareItem(event);
    if (!commandOutput(event) || event.facts.identityConflict) continue;
    if (event.facts.type === "exec_command_output_delta" && event.facts.callId)
      event.kind = "tool";
    if (event.turnId) continue;
    const id = key(event);
    const owner = id && settledTurns.get(id);
    if (owner === null)
      event.facts = { ...event.facts, identityConflict: true };
    if (owner) {
      event.turnId = owner;
      event.routedCommand = true;
    }
  }
}

export function buildTreeEvidence(input: EvidenceInput) {
  return buildTrajectory(input, prepareCodexEvents);
}
