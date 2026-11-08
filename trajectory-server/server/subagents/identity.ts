import { isJsonRecord, type JsonRecord, type AgentMetadata } from "../types.js";

export function asText(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (
    Array.isArray(value) &&
    value.length &&
    value.every((part) => typeof part === "string")
  )
    return value.join("/");
  return null;
}

export function isGuardianSession(metadata: unknown): boolean {
  const record = isJsonRecord(metadata) ? metadata : {};
  const source = isJsonRecord(record.source) ? record.source : {};
  const subagent = isJsonRecord(source.subagent) ? source.subagent : {};
  const subAgent = isJsonRecord(source.sub_agent) ? source.sub_agent : {};
  return (
    record.thread_source === "guardian_review" ||
    subagent.other === "guardian" ||
    subAgent.other === "guardian"
  );
}

function typedSource(record: JsonRecord) {
  const source = recordValue(record.source);
  const subAgent = recordValue(source.sub_agent);
  const subagent = recordValue(source.subagent);
  const value = subAgent.thread_spawn ?? subagent.thread_spawn;
  const spawn = isJsonRecord(value) ? value : null;
  const typed =
    Object.hasOwn(source, "sub_agent") || Object.hasOwn(source, "subagent");
  return { spawn, typed };
}

function textId(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function legacyIdentity(record: JsonRecord, parent: string | null): boolean {
  const identity =
    asText(record.agent_path) ||
    asText(record.agent_nickname) ||
    asText(record.agent_role);
  return Boolean(
    typeof record.source === "string" &&
    record.source.trim().length > 0 &&
    parent &&
    identity,
  );
}

function agentText(
  record: JsonRecord,
  spawn: JsonRecord | null,
  field: string,
): string | null {
  return asText(record[field]) ?? (spawn ? asText(spawn[field]) : null);
}

function spawnDepth(spawn: JsonRecord | null): number | null {
  const depth = spawn?.depth;
  return typeof depth === "number" && Number.isSafeInteger(depth)
    ? depth
    : null;
}

export function subagentMetadataFromSession(
  metadata: unknown,
): AgentMetadata | null {
  const record = isJsonRecord(metadata) ? metadata : {};
  const { spawn, typed } = typedSource(record);
  if (isGuardianSession(metadata) || (typed && !spawn)) return null;
  const directParent = textId(record.parent_thread_id);
  if (!spawn && !legacyIdentity(record, directParent)) return null;
  const sourceParent = textId(spawn?.parent_thread_id);
  return {
    threadId: textId(record.id),
    parentThreadId: sourceParent ?? directParent,
    sourceParentThreadId: sourceParent,
    conflict: parentConflict(sourceParent, directParent),
    agentPath: agentText(record, spawn, "agent_path"),
    nickname: agentText(record, spawn, "agent_nickname"),
    role: agentText(record, spawn, "agent_role"),
    depth: spawnDepth(spawn),
  };
}

function recordValue(value: unknown): JsonRecord {
  return isJsonRecord(value) ? value : {};
}

function parentConflict(source: string | null, direct: string | null): boolean {
  return Boolean(source && direct && direct !== source);
}
