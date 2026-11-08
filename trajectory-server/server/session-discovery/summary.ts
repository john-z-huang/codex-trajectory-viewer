import type { Session, SessionSummary, JsonRecord } from "../types.js";
function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
function archivedValue(value: unknown, fallback: boolean): boolean {
  if (value == null) return fallback;
  return typeof value === "string"
    ? /^(1|true|yes)$/i.test(value)
    : Boolean(value);
}
function updatedValue(row: JsonRecord, fallback: string): unknown {
  const updatedAtMs = Number(row.updated_at_ms);
  if (row.updated_at != null) return row.updated_at;
  if (
    row.updated_at_ms != null &&
    Number.isFinite(updatedAtMs) &&
    !Number.isNaN(new Date(updatedAtMs).valueOf())
  )
    return new Date(updatedAtMs).toISOString();
  return fallback;
}
function publicSession(session: Session) {
  const summary = { ...session };
  for (const key of Object.keys(summary)) {
    if (key.startsWith("_")) Reflect.deleteProperty(summary, key);
  }
  return summary;
}
export function mergeThreadSummary(
  session: Session,
  row: JsonRecord = {},
): SessionSummary {
  const archived = archivedValue(row.archived, session.archived);
  const updatedAt = updatedValue(row, session.timestamp);
  const title = summaryTitle(session, row);
  return {
    ...publicSession(session),
    title,
    cwd: typeof row.cwd === "string" && row.cwd ? row.cwd : session.cwd,
    model: row.model ?? null,
    tokens_used: row.tokens_used ?? null,
    source: row.source ?? null,
    agent: session._agent ?? null,
    guardian: Boolean(session._guardian),
    archived,
    updatedAt,
  };
}

function summaryTitle(session: Session, row: JsonRecord) {
  const titleCandidates: unknown[] = [
    row.name,
    row.title,
    session._metadataName,
    session._metadataTitle,
    row.preview,
    row.first_user_message,
    session._initialUserMessage,
    session.preview,
  ];
  const title =
    titleCandidates
      .find(
        (candidate): candidate is string =>
          typeof candidate === "string" && candidate.trim().length > 0,
      )
      ?.trim() ??
    stringValue(row.title) ??
    session.preview;

  return title;
}
