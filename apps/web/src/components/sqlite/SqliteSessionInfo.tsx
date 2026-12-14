import { useState } from "react";
import type { SqliteTableDto } from "../../types/api.ts";
import { SqliteTurnMessages } from "./SqliteTurnMessages.tsx";

export interface SqliteSessionInfoProps {
  database: string;
  table: SqliteTableDto;
}

function fieldText(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2) ?? String(value);
}

const THREAD_DISPLAY_FIELDS = [
  "id",
  "rollout_path",
  "source",
  "model_provider",
  "cwd",
  "title",
  "tokens_used",
  "git_branch",
  "git_origin_url",
  "cli_version",
  "model",
  "reasoning_effort",
  "history_mode",
] as const;

function SessionInfoRow({
  visibleFields,
  row,
  turn,
  messages,
}: {
  visibleFields?: readonly string[];
  row: Record<string, unknown>;
  turn: boolean;
  messages: NonNullable<SqliteTableDto["turnMessages"]>[number] | undefined;
}) {
  const [rawOpen, setRawOpen] = useState(false);
  const fields = visibleFields
    ? visibleFields
        .filter((key) => Object.hasOwn(row, key))
        .map((key) => [key, row[key]] as const)
    : Object.entries(row ?? {});

  return (
    <div className="sqlite-session-info-record">
      {turn ? (
        <SqliteTurnMessages messages={messages} />
      ) : (
        <dl className="sqlite-session-info-row">
          {fields.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{fieldText(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      <details
        className="sqlite-session-info-raw"
        onToggle={(event) => setRawOpen(event.currentTarget.open)}
      >
        <summary>原始 JSON</summary>
        {rawOpen && (
          <pre className="sqlite-row">{JSON.stringify(row, null, 2)}</pre>
        )}
      </details>
    </div>
  );
}

export function SqliteSessionInfo({ database, table }: SqliteSessionInfoProps) {
  const rows = Array.isArray(table.rows) ? table.rows : [];

  return (
    <section className="sqlite-session-info-table" data-table={table.table}>
      <h3>
        {table.table} <span>{rows.length} 条</span>
      </h3>
      {table.reason && <p className="source-note">{table.reason}</p>}
      {!rows.length && !table.reason && (
        <p className="source-note">没有关联记录</p>
      )}
      {rows.map((row, index) => (
        <SessionInfoRow
          visibleFields={
            database === "state_5.sqlite" && table.table === "threads"
              ? THREAD_DISPLAY_FIELDS
              : undefined
          }
          row={row}
          turn={
            database === "thread_history_1.sqlite" &&
            table.table === "thread_turns"
          }
          messages={table.turnMessages?.[index]}
          key={index}
        />
      ))}
    </section>
  );
}
