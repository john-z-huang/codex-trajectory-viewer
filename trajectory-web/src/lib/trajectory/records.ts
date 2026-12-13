import { property } from "../json-fields.ts";
import {
  projectSqliteRow,
  projectSqliteTimelineRow,
} from "../sqlite-history.ts";
import { rolloutFacts, sqliteFacts, timestamp } from "./facts.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";
import type {
  ActivityKind,
  Boundary,
  EvidenceEvent,
  EvidenceInput,
  Facts,
  Phase,
} from "./types.ts";

const boundaries = new Map<string, Boundary>([
  ["thread_turns", "summary"],
  ["task_started", "start"],
  ["turn_started", "start"],
  ["task_complete", "end"],
  ["task_completed", "end"],
  ["turn_complete", "end"],
  ["turn_completed", "end"],
  ["turn_aborted", "interrupt"],
  ["task_interrupted", "interrupt"],
  ["turn_interrupted", "interrupt"],
  ["task_aborted", "interrupt"],
]);
const phases = new Map<string, Phase>([
  ["item_completed", "complete"],
  ["item_started", "start"],
  ["hook_started", "begin"],
  ["hook_completed", "end"],
  ["function_call", "request"],
  ["custom_tool_call", "request"],
  ["function_call_output", "return"],
  ["custom_tool_call_output", "return"],
  ["functionCallOutput", "return"],
  ["exec_command_begin", "begin"],
  ["exec_command_end", "end"],
  ["mcp_tool_call_begin", "begin"],
  ["mcp_tool_call_end", "end"],
  ["patch_apply_begin", "begin"],
  ["patch_apply_end", "end"],
  ["dynamic_tool_call_begin", "begin"],
  ["dynamic_tool_call_end", "end"],
]);
const itemKinds = new Map<string, ActivityKind>([
  ["usermessage", "user"],
  ["agentmessage", "assistant"],
  ["reasoning", "reasoning"],
  ["commandexecution", "tool"],
  ["dynamictoolcall", "tool"],
  ["mcptoolcall", "tool"],
  ["collabagenttoolcall", "tool"],
  ["functioncalloutput", "tool"],
  ["filechange", "file"],
  ["patchapplybegin", "file"],
  ["patchapplyend", "file"],
  ["hookstarted", "hook"],
  ["hookcompleted", "hook"],
  ["sessionmeta", "context"],
  ["sessionmetaentry", "context"],
  ["turncontext", "context"],
  ["compacted", "context"],
  ["retainedcontext", "context"],
  ["threads", "context"],
  ["threadgoals", "context"],
]);
function activityKind(
  entry: TimelineDisplayFields,
  facts: Facts,
): ActivityKind {
  if (entry.warning) return "unknown";
  if (facts.delegation) return "delegation";
  const key = (facts.itemType ?? facts.type).replaceAll("_", "").toLowerCase();
  if (itemKinds.has(key)) return itemKinds.get(key)!;
  if (key.startsWith("agentreasoning")) return "reasoning";
  if (entry.kind === "user" || entry.kind === "assistant") return entry.kind;
  if (
    entry.kind.startsWith("tool-") ||
    ["begin", "end"].includes(String(phases.get(facts.type)))
  )
    return "tool";
  return "unknown";
}
function phaseOf(facts: Facts, entry: TimelineDisplayFields): Phase {
  if (facts.delegation) {
    const kind = facts.delegation.kind ?? "";
    if (["started", "interacted"].includes(kind)) return "begin";
    if (["completed", "interrupted"].includes(kind)) return "end";
  }
  return (
    phases.get(facts.type) ??
    (entry.source === "sqlite" ? "snapshot" : "content")
  );
}
function projectedFacts(entry: TimelineDisplayFields): Facts {
  if (!entry.trace) return rolloutFacts(entry.record);
  const { textSlices, ...facts } = entry.trace;
  if (textSlices && typeof entry.text === "string") {
    for (const [key, start, end] of textSlices)
      facts[key] = entry.text.slice(start, end);
  }
  return facts;
}
function entryFacts(entry: TimelineDisplayFields, table?: string) {
  if (table) return sqliteFacts(entry.rawValue, table);
  const facts = projectedFacts(entry);
  const phase = phases.get(facts.type);
  if (phase === "request" && !facts.arguments && typeof entry.text === "string")
    return { ...facts, arguments: entry.text };
  if (
    entry.kind === "tool-result" &&
    !facts.output &&
    entry.contentParts?.length === 1
  )
    return { ...facts, output: entry.contentParts[0].text };
  return facts;
}
function phaseTimestamp(
  facts: Facts,
  entry: TimelineDisplayFields,
  phase: Phase,
) {
  const recorded = facts.occurredAt ?? timestamp(entry.timestamp);
  if (recorded) return recorded;
  const role = boundaries.get(facts.type) ?? phase;
  if (["start", "begin"].includes(role)) return facts.startedAt ?? null;
  if (["end", "interrupt", "complete"].includes(role))
    return facts.endedAt ?? null;
  return null;
}
function evidence(
  input: EvidenceInput,
  entry: TimelineDisplayFields,
  locator: EvidenceEvent["locator"],
): EvidenceEvent {
  const source = locator.table ? "sqlite" : "jsonl";
  const sessionId = input.sessionId ?? "";
  const facts = entryFacts(entry, locator.table);
  const phase = phaseOf(facts, entry);
  const threadId = facts.threadId ?? input.threadId ?? null;
  const projected = facts.delegation
    ? { ...entry, subagentActivity: facts.delegation }
    : entry;
  return {
    id: JSON.stringify([
      sessionId,
      threadId,
      source,
      locator.database,
      locator.table,
      locator.position,
    ]),
    sessionId,
    threadId,
    turnId: facts.turnId ?? null,
    source,
    locator,
    timestamp: phaseTimestamp(facts, entry, phase),
    entry: projected,
    facts,
    kind: activityKind(projected, facts),
    phase,
    boundary: boundaries.get(facts.type),
    relations: [],
  };
}
function metadataEntry(
  table: string,
  row: unknown,
  position: number,
): TimelineDisplayFields {
  const projection = projectSqliteRow(table, row);
  const time = property(row, "created_at_ms") ?? property(row, "started_at_ms");
  return {
    lineNumber: position,
    kind: "metadata",
    source: "sqlite",
    title: projection.title,
    fields: projection.fields,
    contentParts: projection.blocks,
    timestamp: timestamp(time) ?? null,
    warning: projection.warning,
    rawValue: row,
  };
}
function historyEvent(
  input: EvidenceInput,
  entry: TimelineDisplayFields,
  pageSize?: number,
) {
  const position = entry.lineNumber;
  return evidence(input, entry, {
    database: "thread_history_1.sqlite",
    table: "thread_items",
    position,
    page: pageSize ? Math.ceil(position / pageSize) : 1,
    revision: input.supplementRevision ?? entry.originalLocator?.revision,
  });
}
export function sqliteEvents(input: EvidenceInput): EvidenceEvent[] {
  const result: EvidenceEvent[] = [];
  for (const source of input.sources) {
    for (const table of source.tables) {
      if (table.table === "thread_items" && input.historyEntries) continue;
      const { pageSize: size = 0, page = 1 } = table.pagination ?? {};
      const offset = (page - 1) * size;
      table.rows.forEach((row, index) => {
        const position = index + 1 + offset;
        if (table.table === "thread_items") {
          const entry = projectSqliteTimelineRow(
            row,
            position,
            input.supplementRevision,
          );
          result.push(historyEvent(input, entry, size));
        } else
          result.push(
            evidence(input, metadataEntry(table.table, row, position), {
              database: source.database,
              table: table.table,
              position,
              ...(size ? { page: Math.ceil(position / size) } : {}),
              revision: input.supplementRevision,
            }),
          );
      });
    }
  }
  for (const entry of input.historyEntries ?? [])
    result.push(historyEvent(input, entry, input.historyPageSize));
  return result;
}
export function jsonlEvents(input: EvidenceInput) {
  return [...input.entries]
    .sort((a, b) => a.lineNumber - b.lineNumber)
    .map((entry) =>
      evidence(input, entry, {
        position: entry.lineNumber,
        revision: entry.originalLocator?.revision ?? input.revision,
      }),
    );
}
